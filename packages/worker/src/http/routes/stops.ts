import type { ListStopsResponse, StopListItem } from "@rearview/shared";
import { json } from "../responses";

/** GET: the user's stops, newest first, with live status from each session. */
export async function listStops(env: Env, uid: string): Promise<Response> {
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
