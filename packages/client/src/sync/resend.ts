import { type Api, ApiError } from "../api/api";
import { EncounterLink } from "./link";
import type { LocalBuffer, StoredEncounter } from "./store";

const OPEN_TIMEOUT_MS = 15_000;
const ACK_TIMEOUT_MS = 60_000;
const ENDED_TIMEOUT_MS = 5_000;

export interface ResendDeps {
  api: Api;
  buffer: LocalBuffer;
  ownerUid: string;
  /** The stop being recorded now, if any; its own link handles it. */
  activeEncounterId: string | null;
}

let running: Promise<void> | null = null;

/**
 * Sends windows left on the device by earlier stops (app killed, connection lost, Stop with
 * unacked windows), then `end` if the user had confirmed Stop but it never reached the
 * server. One run at a time; what still fails waits for the next run.
 */
/**
 * Resolves when the current run (if any) has finished. Its errors are logged where it was
 * started, so this never rejects.
 */
export function resendIdle(): Promise<void> {
  return (running ?? Promise.resolve()).then(
    () => undefined,
    () => undefined,
  );
}

export function resendPending(deps: ResendDeps): Promise<void> {
  running ??= resendAll(deps).finally(() => {
    running = null;
  });
  return running;
}

async function resendAll(deps: ResendDeps): Promise<void> {
  for (const encounter of await deps.buffer.encounters()) {
    if (encounter.ownerUid !== deps.ownerUid) continue;
    if (encounter.encounterId === deps.activeEncounterId) continue;
    try {
      await resendOne(deps, encounter);
    } catch (error) {
      console.error(`Resend failed for ${encounter.encounterId}`, error);
    }
  }
}

/** The server answers 404 for the owner's own stop only once it was deleted. */
export function isDeletedOnServer(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

async function resendOne(
  { api, buffer }: ResendDeps,
  encounter: StoredEncounter,
): Promise<void> {
  const { encounterId } = encounter;
  const pending = await buffer.countWindows(encounterId);
  const needsEnd = encounter.stoppedByUser && !encounter.endSent;
  if (pending === 0 && !needsEnd) {
    await buffer.deleteEncounter(encounterId);
    return;
  }

  let refused: unknown = null;
  const link = new EncounterLink(encounterId, api, buffer, {
    onFatal: (error) => {
      refused = error;
    },
  });
  link.start();
  try {
    if (!(await link.waitForOpen(OPEN_TIMEOUT_MS))) {
      if (isDeletedOnServer(refused)) {
        // Deleted from another device: nothing will ever accept this audio.
        console.warn(`Stop ${encounterId} was deleted; dropping its audio`);
        await buffer.forgetEncounter(encounterId);
      }
      return;
    }
    const allAcked = await link.waitForAcks(ACK_TIMEOUT_MS);
    let endDone = !needsEnd;
    if (needsEnd && link.sendEnd()) {
      await buffer.updateEncounter(encounterId, { endSent: true });
      endDone = await link.waitForEnded(ENDED_TIMEOUT_MS);
      // Not confirmed: the next run sends `end` again (the server ignores a repeat).
      if (!endDone)
        await buffer.updateEncounter(encounterId, { endSent: false });
    }
    if (allAcked && endDone) await buffer.deleteEncounter(encounterId);
  } finally {
    link.close();
  }
}
