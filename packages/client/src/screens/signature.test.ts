import { SIGNATURE_LINES, SIGNATURE_PHRASE } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { lineHint } from "./signature";

// No DOM here: the line highlighting and taps are checked by hand on a phone. The pause
// detection behind them is tested in line-follower.test.ts.
describe("Voice signature lines", () => {
  it("the hint tells the user to tap Stop on the last line", () => {
    expect(lineHint(false)).toMatch(/Tap the one you are reading/);
    expect(lineHint(true)).toMatch(/Tap Stop/);
  });

  it("the server checks the same words the screen shows", () => {
    expect(SIGNATURE_PHRASE).toBe(SIGNATURE_LINES.join(" "));
    expect(SIGNATURE_LINES.length).toBe(5);
  });
});
