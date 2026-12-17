import { SIGNATURE_LINES, SIGNATURE_PHRASE } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import {
  coverage,
  isTooQuiet,
  judgePhrase,
  rms,
  wordsOf,
} from "../../src/signature/check";
import { tone } from "../fixtures/audio";

describe("voice signature check", () => {
  it("normalizes words: case, punctuation and apostrophes don't matter", () => {
    expect(wordsOf("Rearview. When I drive, I DON'T  stop!")).toEqual([
      "rearview",
      "when",
      "i",
      "drive",
      "i",
      "dont",
      "stop",
    ]);
  });

  it("counts the phrase's words heard in order", () => {
    expect(coverage(["a", "b", "c", "d"], ["a", "x", "c", "d"])).toBe(0.75);
    expect(coverage(["a", "b", "c", "d"], ["d", "c", "b", "a"])).toBe(0.25);
    expect(coverage(["a", "b"], [])).toBe(0);
  });

  it("accepts the phrase as Whisper writes it, with a few words split or lost", () => {
    expect(judgePhrase(SIGNATURE_PHRASE)).toBe("accepted");
    expect(
      judgePhrase(
        "This is my voice for rear view. I'm on my way home. My hands stay on the wheel. I speak slowly and clearly. Every trip ends safely.",
      ),
    ).toBe("accepted");
  });

  it("accepts a line read twice after Back", () => {
    const [first, second, ...rest] = SIGNATURE_LINES;
    expect(judgePhrase([first, second, second, ...rest].join(" "))).toBe(
      "accepted",
    );
  });

  it("refuses half the phrase or other speech", () => {
    expect(
      judgePhrase("This is my voice for Rearview. I am on my way home."),
    ).toBe("unclear");
    expect(judgePhrase("License and registration, please.")).toBe("unclear");
    expect(judgePhrase("")).toBe("unclear");
  });

  it("calls a recording too quiet when it is short or near silent", () => {
    expect(rms(tone(1000, 0.5))).toBeCloseTo(0.5 / Math.SQRT2, 2);
    expect(isTooQuiet(tone(12_000, 0.1))).toBe(false);
    expect(isTooQuiet(tone(3000, 0.1))).toBe(true);
    expect(isTooQuiet(tone(12_000, 0.001))).toBe(true);
  });
});
