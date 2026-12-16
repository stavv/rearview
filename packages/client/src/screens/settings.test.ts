import { describe, expect, it } from "vitest";
import { placementTipText } from "./home";
import { covertHint } from "./settings";

// The client tests run without a DOM, so these cover the text choices, not the switches or the
// rendered rows. Covert mode's saving is tested in covert-mode.test.ts; the locked "Coaching
// on screen" switch and the rows are checked by hand in the browser.
describe("Covert mode text", () => {
  it("the Settings hint follows the setting", () => {
    expect(covertHint(true)).toMatch(/music player/);
    expect(covertHint(false)).toMatch(/big text/);
  });

  it("the Home tip follows the setting", () => {
    expect(placementTipText(true)).toMatch(/short notes/);
    expect(placementTipText(false)).toMatch(/big text/);
  });
});
