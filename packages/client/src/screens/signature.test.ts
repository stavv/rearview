import { SIGNATURE_LINES, SIGNATURE_PHRASE } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { nextLabel } from "./signature";

// No DOM here: the one-line-at-a-time screen and its buttons are checked by hand on a phone.
describe("Voice signature lines", () => {
  it("the main button says Next, then Done on the last line", () => {
    expect(nextLabel(0, 5)).toBe("Next");
    expect(nextLabel(3, 5)).toBe("Next");
    expect(nextLabel(4, 5)).toBe("Done");
  });

  it("the server checks the same words the screen shows", () => {
    expect(SIGNATURE_PHRASE).toBe(SIGNATURE_LINES.join(" "));
    expect(SIGNATURE_LINES.length).toBe(5);
  });
});
