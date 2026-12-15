import { importX509, type JWTVerifyGetKey } from "jose";

/**
 * Firebase ID token verification, following "Verify ID tokens using a third-party JWT library":
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens
 */

/** Google's public certificates for Firebase ID tokens: `{ kid: PEM }`. */
export const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

/** Reads `max-age` from a Cache-Control header; null when absent. */
export function parseMaxAgeSeconds(cacheControl: string | null): number | null {
  const match = cacheControl?.match(/(?:^|[,\s])max-age=(\d+)/i);
  return match?.[1] === undefined ? null : Number(match[1]);
}

type Fetcher = (url: string) => Promise<Response>;

/** Google's certificates couldn't be loaded: a retry may work, the token may be fine. */
export class KeysUnavailable extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "KeysUnavailable";
  }
}

/**
 * Key lookup for jwtVerify backed by Google's certificate endpoint. Keys are cached for the
 * response's max-age, as the Firebase docs require; without a max-age nothing is cached.
 */
export function firebaseKeyGetter(
  fetcher: Fetcher = (url) => fetch(url),
  nowMs: () => number = Date.now,
): JWTVerifyGetKey {
  let cache: { keys: Map<string, CryptoKey>; expiresAtMs: number } | null =
    null;

  async function load(): Promise<Map<string, CryptoKey>> {
    if (cache !== null && nowMs() < cache.expiresAtMs) return cache.keys;
    try {
      return await fetchKeys();
    } catch (error) {
      throw new KeysUnavailable(
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }
  }

  async function fetchKeys(): Promise<Map<string, CryptoKey>> {
    const response = await fetcher(FIREBASE_CERTS_URL);
    if (!response.ok) {
      throw new Error(
        `Fetching Firebase certificates failed: HTTP ${response.status}`,
      );
    }
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new Error("Firebase certificates response is not an object");
    }
    const keys = new Map<string, CryptoKey>();
    for (const [kid, pem] of Object.entries(body)) {
      if (typeof pem !== "string")
        throw new Error(`Certificate ${kid} is not a string`);
      keys.set(kid, await importX509(pem, "RS256"));
    }
    const maxAge = parseMaxAgeSeconds(response.headers.get("cache-control"));
    cache =
      maxAge === null ? null : { keys, expiresAtMs: nowMs() + maxAge * 1000 };
    return keys;
  }

  return async (header) => {
    if (header.kid === undefined) throw new Error('Token header has no "kid"');
    const key = (await load()).get(header.kid);
    if (key === undefined) throw new Error(`Unknown key id "${header.kid}"`);
    return key;
  };
}
