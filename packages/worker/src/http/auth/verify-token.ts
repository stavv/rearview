import { type JWTVerifyGetKey, jwtVerify } from "jose";
import { KeysUnavailable } from "./firebase-keys";

/** Accepted clock difference between Google and the Worker, in seconds. */
const CLOCK_TOLERANCE_S = 5;

export type VerifyResult =
  | { ok: true; uid: string }
  /** `retryable`: the token couldn't be checked (keys unavailable), not found bad. */
  | { ok: false; reason: string; retryable: boolean };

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
    return {
      ok: false,
      reason: "FIREBASE_PROJECT_ID is not configured",
      retryable: false,
    };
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
      retryable: error instanceof KeysUnavailable,
    };
  }
  // jose doesn't require iat or auth_time to be in the past; Firebase does.
  for (const claim of ["iat", "auth_time"]) {
    const value = payload[claim];
    if (typeof value !== "number" || value > nowS + CLOCK_TOLERANCE_S) {
      return {
        ok: false,
        reason: `"${claim}" must be a time in the past`,
        retryable: false,
      };
    }
  }
  const sub = payload.sub;
  if (typeof sub !== "string" || sub === "") {
    return {
      ok: false,
      reason: '"sub" must be a non-empty string',
      retryable: false,
    };
  }
  return { ok: true, uid: sub };
}
