import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload,
  SignJWT,
} from "jose";
import type { AuthConfig } from "../../src/http/auth/verify-token";

export const PROJECT_ID = "rearview-test";
const KID = "test-kid";

const { privateKey, publicKey } = await generateKeyPair("RS256", {
  extractable: true,
});

/** AuthConfig that trusts only the test key. */
export const testAuth: AuthConfig = {
  projectId: PROJECT_ID,
  getKey: createLocalJWKSet({
    keys: [{ ...(await exportJWK(publicKey)), kid: KID, alg: "RS256" }],
  }),
};

/** A Firebase-shaped ID token for `uid`; `overrides` replace claims, `null` removes one. */
export async function signToken(
  uid: string,
  overrides: Record<string, string | number | null> = {},
  nowS: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const claims: Record<string, string | number | null> = {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    sub: uid,
    iat: nowS - 10,
    auth_time: nowS - 60,
    exp: nowS + 3600,
    ...overrides,
  };
  const payload: JWTPayload = {};
  for (const [name, value] of Object.entries(claims)) {
    if (value !== null) payload[name] = value;
  }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .sign(privateKey);
}
