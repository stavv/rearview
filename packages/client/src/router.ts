export type Route =
  | { name: "home" }
  | { name: "stops" }
  | { name: "summary"; encounterId: string }
  | { name: "account" }
  | { name: "voice" }
  | { name: "signature"; mode: "setup" | "account" };

export const routes = {
  home: "#/",
  stops: "#/stops",
  summary: (encounterId: string): string =>
    `#/stops/${encodeURIComponent(encounterId)}`,
  account: "#/account",
  voice: "#/account/voice",
  /** Recording the voice signature during setup (after sign-in, or from the locked Home). */
  signature: "#/signature",
  /** The same screen opened from Account, with a way back. */
  accountSignature: "#/account/signature",
};

/** Unknown hashes go Home. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [first, second, ...rest] = parts;
  if (first === "stops" && second === undefined) return { name: "stops" };
  if (first === "stops" && second !== undefined && rest.length === 0) {
    return { name: "summary", encounterId: decodeURIComponent(second) };
  }
  if (first === "account" && second === undefined) return { name: "account" };
  if (first === "account" && second === "voice" && rest.length === 0) {
    return { name: "voice" };
  }
  if (first === "signature" && second === undefined) {
    return { name: "signature", mode: "setup" };
  }
  if (first === "account" && second === "signature" && rest.length === 0) {
    return { name: "signature", mode: "account" };
  }
  return { name: "home" };
}
