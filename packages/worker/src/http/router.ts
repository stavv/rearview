import type { AuthConfig } from "./auth/verify-token";
import { authenticate } from "./authenticate";
import { error, notFound } from "./responses";
import { deleteAccount } from "./routes/account";
import { getAudio } from "./routes/audio";
import { createEncounter, deleteEncounter } from "./routes/encounter";
import { listStops } from "./routes/stops";
import { getSummary } from "./routes/summary";

/** `crypto.randomUUID()` output, which is what the client uses as the encounter ID. */
const ENCOUNTER_ID =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LIST_ROUTE = /^\/api\/encounters$/;
const ACCOUNT_ROUTE = /^\/api\/account$/;
const ENCOUNTER_ROUTE = new RegExp(
  `^/api/encounters/(${ENCOUNTER_ID})(?:/(ws|summary)|/audio/(\\d{1,9}))?$`,
);

/** Picks the route; each handler lives in routes/. */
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

  if (ACCOUNT_ROUTE.test(pathname)) {
    if (request.method !== "DELETE") return error("Method not allowed", 405);
    const user = await authenticate(request, auth);
    if ("response" in user) return user.response;
    return deleteAccount(env, user.uid);
  }

  const match = pathname.match(ENCOUNTER_ROUTE);
  const encounterId = match?.[1];
  if (match === null || encounterId === undefined) return notFound();
  const [, , action, seq] = match;

  if (action === "ws") {
    if (request.method !== "GET") return error("Method not allowed", 405);
    // The ticket in the URL is the credential here; the DO checks and burns it.
    return env.ENCOUNTER_SESSION.getByName(encounterId).fetch(request);
  }

  const isEncounter = action === undefined && seq === undefined;
  const allowed = isEncounter ? ["POST", "DELETE"] : ["GET"];
  if (!allowed.includes(request.method))
    return error("Method not allowed", 405);
  const user = await authenticate(request, auth);
  if ("response" in user) return user.response;

  if (action === "summary") return getSummary(env, user.uid, encounterId);
  if (seq !== undefined)
    return getAudio(env, user.uid, encounterId, Number(seq));
  return request.method === "DELETE"
    ? deleteEncounter(env, user.uid, encounterId)
    : createEncounter(env, user.uid, encounterId);
}
