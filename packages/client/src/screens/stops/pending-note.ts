import type { LocalBuffer } from "../../sync/store";
import { h } from "../../ui/dom";

/**
 * "N pieces of audio still on this phone", for the signed-in user's stops only: resend uploads
 * only those, so another user's leftovers would never go away.
 */
export function pendingNote(
  buffer: LocalBuffer,
  ownerUid: string,
): { el: HTMLElement; refresh(isDisposed: () => boolean): void } {
  const el = h("p", { class: "muted small", hidden: true });
  return {
    el,
    refresh: (isDisposed) => {
      countPending(buffer, ownerUid)
        .then((total) => {
          if (isDisposed()) return;
          el.hidden = total === 0;
          el.textContent = `${total} piece${total === 1 ? "" : "s"} of audio still on this phone. Rearview uploads them when it can.`;
        })
        .catch((error: unknown) => {
          console.error("Could not count buffered audio", error);
        });
    },
  };
}

export async function countPending(
  buffer: Pick<LocalBuffer, "encounters" | "countWindows">,
  ownerUid: string,
): Promise<number> {
  const mine = (await buffer.encounters()).filter(
    (e) => e.ownerUid === ownerUid,
  );
  const counts = await Promise.all(
    mine.map((e) => buffer.countWindows(e.encounterId)),
  );
  return counts.reduce((sum, n) => sum + n, 0);
}
