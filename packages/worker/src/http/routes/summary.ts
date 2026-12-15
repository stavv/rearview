import { json, notFound } from "../responses";

/** GET: the newest summary, for the owner only; 404 while none is ready. */
export async function getSummary(
  env: Env,
  uid: string,
  encounterId: string,
): Promise<Response> {
  const summary =
    await env.ENCOUNTER_SESSION.getByName(encounterId).summaryFor(uid);
  return summary === null ? notFound() : json(summary, 200);
}
