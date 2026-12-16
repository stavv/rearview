export type Route =
  | { name: "home" }
  | { name: "stops" }
  | { name: "summary"; encounterId: string }
  | { name: "account" }
  | { name: "settings" }
  | { name: "voice" }
  | { name: "signature"; mode: "setup" | "settings" };

export const routes = {
  home: "#/",
  stops: "#/stops",
  summary: (encounterId: string): string =>
    `#/stops/${encodeURIComponent(encounterId)}`,
  account: "#/account",
  settings: "#/settings",
  /** Coaching voice: kept for a future native app; nothing links to it in the web app. */
  voice: "#/settings/voice",
  /** Recording the voice signature during setup (after sign-in, or from the locked Home). */
  signature: "#/signature",
  /** The same screen opened from Settings, with a way back. */
  settingsSignature: "#/settings/signature",
};

/**
 * Unknown hashes go Home. That includes the old `#/account/signature` and `#/account/voice`,
 * on purpose: both screens are reached only from in-app links, and Settings is one tap away.
 */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [first, second, ...rest] = parts;
  if (first === "stops" && second === undefined) return { name: "stops" };
  if (first === "stops" && second !== undefined && rest.length === 0) {
    return { name: "summary", encounterId: decodeURIComponent(second) };
  }
  if (first === "account" && second === undefined) return { name: "account" };
  if (first === "settings" && second === undefined) return { name: "settings" };
  if (first === "settings" && second === "voice" && rest.length === 0) {
    return { name: "voice" };
  }
  if (first === "signature" && second === undefined) {
    return { name: "signature", mode: "setup" };
  }
  if (first === "settings" && second === "signature" && rest.length === 0) {
    return { name: "signature", mode: "settings" };
  }
  return { name: "home" };
}
