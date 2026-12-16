import { describe, expect, it } from "vitest";
import { initials } from "./account";

describe("initials", () => {
  it.each([
    ["Ada Lovelace", false, "AL"],
    ["ada", false, "A"],
    ["Ada King Lovelace", false, "AK"],
    ["J.R. Smith", false, "JS"],
    ["Ada @ Work", false, "AW"],
    ["Ada (@ada)", false, "AA"],
    ["ada@example.com", true, "A"],
    ["ada.lovelace@example.com", true, "A"],
    ["", false, ""],
    ["😀 Ada", false, "😀A"],
  ])("%j (email: %j) → %j", (name, isEmail, expected) => {
    expect(initials(name, isEmail)).toBe(expected);
  });
});
