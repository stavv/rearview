import { bearerToken } from "./auth/bearer";
import { type AuthConfig, verifyFirebaseIdToken } from "./auth/verify-token";
import { error } from "./responses";

/** Every API route except the WebSocket. Returns the user ID, or the error response to send. */
export async function authenticate(
  request: Request,
  auth: AuthConfig,
): Promise<{ uid: string } | { response: Response }> {
  if (auth.projectId === "") {
    console.error(
      "FIREBASE_PROJECT_ID is not configured; refusing every request",
    );
    return { response: error("Server is not configured", 503) };
  }
  const token = bearerToken(request);
  if (token === null) return { response: error("Missing bearer token", 401) };
  const result = await verifyFirebaseIdToken(token, auth);
  if (!result.ok) {
    if (result.retryable) {
      // Not the token's fault: a 401 would make the client give up on a live stop.
      console.error("Could not check a token", result.reason);
      return { response: error("Can't check sign-in right now", 503) };
    }
    return { response: error("Invalid token", 401) };
  }
  return { uid: result.uid };
}
