import { importX509, type JWTVerifyGetKey, jwtVerify } from "jose";

/**
 * Firebase ID token verification, following "Verify ID tokens using a third-party JWT library":
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens
 */

/** Google's public certificates for Firebase ID tokens: `{ kid: PEM }`. */
export const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

/** Accepted clock difference between Google and the Worker, in seconds. */
const CLOCK_TOLERANCE_S = 5;

export type VerifyResult =
  { ok: true; uid: string } | { ok: false; reason: string };

export interface AuthConfig {
  projectId: string;
  getKey: JWTVerifyGetKey;
}

export async function verifyFirebaseIdToken(
  token: string,
  config: AuthConfig,
  nowS: number = Math.floor(Date.now() / 1000),
): Promise<VerifyResult> {
  if (config.projectId === "") {
    return { ok: false, reason: "FIREBASE_PROJECT_ID is not configured" };
  }
  let payload: Record<string, unknown>;
  try {
    // jose checks the signature, alg, exp, iss and aud.
    const result = await jwtVerify(token, config.getKey, {
      algorithms: ["RS256"],
      issuer: `https://securetoken.google.com/${config.projectId}`,
      audience: config.projectId,
      requiredClaims: ["exp", "iat", "sub", "auth_time"],
      clockTolerance: CLOCK_TOLERANCE_S,
      currentDate: new Date(nowS * 1000),
    });
    payload = result.payload;
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  // jose doesn't require iat or auth_time to be in the past; Firebase does.
  for (const claim of ["iat", "auth_time"]) {
    const value = payload[claim];
    if (typeof value !== "number" || value > nowS + CLOCK_TOLERANCE_S) {
      return { ok: false, reason: `"${claim}" must be a time in the past` };
    }
  }
  const sub = payload.sub;
  if (typeof sub !== "string" || sub === "") {
    return { ok: false, reason: '"sub" must be a non-empty string' };
  }
  return { ok: true, uid: sub };
}

/** Reads `max-age` from a Cache-Control header; null when absent. */
export function parseMaxAgeSeconds(cacheControl: string | null): number | null {
  const match = cacheControl?.match(/(?:^|[,\s])max-age=(\d+)/i);
  return match?.[1] === undefined ? null : Number(match[1]);
}

type Fetcher = (url: string) => Promise<Response>;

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

/** Extracts the token from `Authorization: Bearer <token>`. */
export function bearerToken(request: Request): string | null {
  const match = request.headers
    .get("authorization")
    ?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}
