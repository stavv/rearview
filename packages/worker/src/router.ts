import type {
  CreateEncounterResponse,
  ListStopsResponse,
  StopListItem,
} from "@rearview/shared";
import { type AuthConfig, bearerToken, verifyFirebaseIdToken } from "./auth";
import { audioKey } from "./config";

/** `crypto.randomUUID()` output, which is what the client uses as the encounter ID. */
const ENCOUNTER_ID =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LIST_ROUTE = /^\/api\/encounters$/;
const ENCOUNTER_ROUTE = new RegExp(
  `^/api/encounters/(${ENCOUNTER_ID})(?:/(ws|summary)|/audio/(\\d{1,9}))?$`,
);

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

function error(message: string, status: number): Response {
  return json({ error: message }, status);
}

/** Someone else's encounter answers exactly like one that doesn't exist. */
const notFound = (): Response => error("Not found", 404);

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
  const { pathname } = new URL(request.url);

  if (LIST_ROUTE.test(pathname)) {
    if (request.method !== "GET") return error("Method not allowed", 405);
    const user = await authenticate(request, auth);
    if ("response" in user) return user.response;
    return listStops(env, user.uid);
  }

  const match = pathname.match(ENCOUNTER_ROUTE);
  const encounterId = match?.[1];
  if (match === null || encounterId === undefined) return notFound();
  const [, , action, seq] = match;
  const session = env.ENCOUNTER_SESSION.getByName(encounterId);

  if (action === "ws") {
    if (request.method !== "GET") return error("Method not allowed", 405);
    // The ticket in the URL is the credential here; the DO checks and burns it.
    return session.fetch(request);
  }

  const expected = action === undefined && seq === undefined ? "POST" : "GET";
  if (request.method !== expected) return error("Method not allowed", 405);
  const user = await authenticate(request, auth);
  if ("response" in user) return user.response;

  if (action === "summary") {
    const summary = await session.summaryFor(user.uid);
    return summary === null ? notFound() : json(summary, 200);
  }
  if (seq !== undefined) {
    if (!(await session.ownedBy(user.uid))) return notFound();
    const object = await env.AUDIO.get(audioKey(encounterId, Number(seq)));
    if (object === null) return notFound();
    return new Response(object.body, {
      headers: {
        "content-type": "audio/wav",
        "cache-control": "private, max-age=3600",
        etag: object.httpEtag,
      },
    });
  }

  const result = await session.open(encounterId, user.uid);
  if (!result.ok) return notFound();
  // Repeated on every POST (idempotent), so a failure here is fixed by the client's retry.
  await env.USER_ACCOUNT.getByName(user.uid).addStop(encounterId);
  const body: CreateEncounterResponse = { ticket: result.ticket };
  return json(body, result.created ? 201 : 200);
}

async function listStops(env: Env, uid: string): Promise<Response> {
  const ids = await env.USER_ACCOUNT.getByName(uid).stopIds();
  const items = await Promise.all(
    ids.map((id) => env.ENCOUNTER_SESSION.getByName(id).stopFor(uid)),
  );
  const stops: StopListItem[] = [];
  for (const item of items) {
    // Copy the fields out of the RPC result (it also carries a disposer under some libs).
    if (item !== null) {
      stops.push({
        encounterId: item.encounterId,
        startedAt: item.startedAt,
        status: item.status,
        summaryReady: item.summaryReady,
      });
    }
  }
  const body: ListStopsResponse = { stops };
  return json(body, 200);
}
