import { describe, expect, it } from "vitest";
import { parseRoute, routes } from "./router";

describe("parseRoute", () => {
  it.each([
    ["", { name: "home" }],
    ["#/", { name: "home" }],
    ["#/stops", { name: "stops" }],
    ["#/account", { name: "account" }],
    ["#/settings/voice", { name: "voice" }],
    ["#/account/voice", { name: "home" }],
    ["#/signature", { name: "signature", mode: "setup" }],
    ["#/settings", { name: "settings" }],
    ["#/settings/signature", { name: "signature", mode: "settings" }],
    ["#/account/signature", { name: "home" }],
    ["#/signature/x", { name: "home" }],
    ["#/nowhere", { name: "home" }],
    ["#/stops/a/b", { name: "home" }],
  ])("%s", (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });

  it("round-trips a summary route", () => {
    expect(parseRoute(routes.summary("1b9d-4f"))).toEqual({
      name: "summary",
      encounterId: "1b9d-4f",
    });
  });
});
