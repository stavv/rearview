import type { CreateEncounterResponse } from "@rearview/shared";
import { error, json, notFound } from "../responses";

/** POST: create the encounter, or give its owner a fresh socket ticket. */
export async function createEncounter(
  env: Env,
  uid: string,
  encounterId: string,
): Promise<Response> {
  const result = await env.ENCOUNTER_SESSION.getByName(encounterId).open(
    encounterId,
    uid,
  );
  if (!result.ok) return notFound();
  // Repeated on every POST (idempotent), so a failure here is fixed by the client's retry.
  await env.USER_ACCOUNT.getByName(uid).addStop(encounterId);
  const body: CreateEncounterResponse = { ticket: result.ticket };
  return json(body, result.created ? 201 : 200);
}

/** DELETE: the stop, its audio and summary, then its row in the list. */
export async function deleteEncounter(
  env: Env,
  uid: string,
  encounterId: string,
): Promise<Response> {
  const result =
    await env.ENCOUNTER_SESSION.getByName(encounterId).deleteStop(uid);
  if (!result.ok) {
    return result.reason === "open"
      ? error("The stop is still recording", 409)
      : notFound();
  }
  // After the data is gone, so a failure here leaves a row that a retry clears.
  await env.USER_ACCOUNT.getByName(uid).removeStop(encounterId);
  return new Response(null, { status: 204 });
}
