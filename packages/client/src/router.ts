export type Route =
  | { name: "home" }
  | { name: "stops" }
  | { name: "summary"; encounterId: string }
  | { name: "account" }
  | { name: "voice" };

export const routes = {
  home: "#/",
  stops: "#/stops",
  summary: (encounterId: string): string =>
    `#/stops/${encodeURIComponent(encounterId)}`,
  account: "#/account",
  voice: "#/account/voice",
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
  return { name: "home" };
}
