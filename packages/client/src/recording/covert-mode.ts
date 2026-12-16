/*
 * Covert mode: the stop looks like a music player and lines show as short notes (toasts). Off,
 * the coaching screen shows the latest line in big text. Kept on the device; on by default.
 */

const COVERT_KEY = "rearview.covertMode";

export function isCovertMode(storage: Pick<Storage, "getItem">): boolean {
  return storage.getItem(COVERT_KEY) !== "off";
}

export function setCovertMode(
  storage: Pick<Storage, "setItem">,
  on: boolean,
): void {
  storage.setItem(COVERT_KEY, on ? "on" : "off");
}

/** Forgets the choice (the account was deleted). */
export function clearCovertMode(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(COVERT_KEY);
}
