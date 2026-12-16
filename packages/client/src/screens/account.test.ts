import { describe, expect, it } from "vitest";
import { initials } from "./account";

describe("initials", () => {
  it.each([
    ["Ada Lovelace", "AL"],
    ["ada", "A"],
    ["Ada King Lovelace", "AK"],
    ["ada@example.com", "A"],
    ["", ""],
    ["😀 Ada", "😀A"],
  ])("%j → %j", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});
