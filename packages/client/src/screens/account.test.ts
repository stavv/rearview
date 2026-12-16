import { describe, expect, it } from "vitest";
import { initials, profileName } from "./account";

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

describe("profileName", () => {
  it("falls back to the email when the display name is missing or empty, without showing it twice", () => {
    expect(
      profileName({ displayName: "Ada Lovelace", email: "ada@example.com" }),
    ).toEqual({
      name: "Ada Lovelace",
      isEmail: false,
      detail: "ada@example.com · Google",
    });
    expect(profileName({ displayName: "", email: "ada@example.com" })).toEqual({
      name: "ada@example.com",
      isEmail: true,
      detail: "Google",
    });
    expect(
      profileName({ displayName: null, email: "ada@example.com" }),
    ).toEqual({ name: "ada@example.com", isEmail: true, detail: "Google" });
    expect(profileName({ displayName: "", email: "" })).toEqual({
      name: "Signed in",
      isEmail: false,
      detail: "Google",
    });
  });
});
