import type { CreateEncounterResponse } from "@rearview/shared";
import { type AuthConfig, bearerToken, verifyFirebaseIdToken } from "./auth";

/** `crypto.randomUUID()` output, which is what the client uses as the encounter ID. */
const ENCOUNTER_ID =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ENCOUNTER_ROUTE = new RegExp(`^/api/encounters/(${ENCOUNTER_ID})(/ws)?$`);

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

function error(message: string, status: number): Response {
  return json({ error: message }, status);
}

/** Every API route except the WebSocket. Returns the user ID, or the error response to send. */
async function authenticate(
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
  if (!result.ok) return { response: error("Invalid token", 401) };
  return { uid: result.uid };
}

export async function handleRequest(
  request: Request,
  env: Env,
  auth: AuthConfig,
): Promise<Response> {
  const url = new URL(request.url);
  const match = url.pathname.match(ENCOUNTER_ROUTE);
  if (match === null) return error("Not found", 404);
  const encounterId = match[1];
  if (encounterId === undefined) return error("Not found", 404);
  const session = env.ENCOUNTER_SESSION.getByName(encounterId);

  if (match[2] === "/ws") {
    if (request.method !== "GET") return error("Method not allowed", 405);
    // The ticket in the URL is the credential here; the DO checks and burns it.
    return session.fetch(request);
  }

  if (request.method !== "POST") return error("Method not allowed", 405);
  const user = await authenticate(request, auth);
  if ("response" in user) return user.response;
  const result = await session.open(encounterId, user.uid);
  // Someone else's encounter looks the same as one that doesn't exist.
  if (!result.ok) return error("Not found", 404);
  const body: CreateEncounterResponse = { ticket: result.ticket };
  return json(body, result.created ? 201 : 200);
}
