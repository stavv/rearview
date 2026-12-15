import { type Api, ApiError } from "../../api/api";
import type { LocalBuffer } from "../../sync/store";

/** Deletes on the server first; the phone's copy goes only once the server copy is gone. */
export async function deleteStop(
  api: Api,
  buffer: LocalBuffer | null,
  encounterId: string,
): Promise<void> {
  try {
    await api.deleteStop(encounterId);
  } catch (error) {
    console.error("Deleting the stop failed", error);
    throw new Error(
      error instanceof ApiError && error.status === 409
        ? "This stop is still recording. Try again in a few minutes."
        : "Couldn't delete the stop. Try again.",
    );
  }
  try {
    await buffer?.forgetEncounter(encounterId);
  } catch (error) {
    // The server copy is gone; leftover windows are refused if resent.
    console.error("Clearing the stop's audio on this phone failed", error);
  }
}
