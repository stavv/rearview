import { describe, expect, it } from "vitest";
import type { StoredEncounter } from "../../sync/store";
import { isBackdropTap } from "../../ui/backdrop";
import { countPending } from "./pending-note";

const box = { left: 0, right: 390, top: 600, bottom: 844 };

describe("isBackdropTap", () => {
  it("closes only for a tap outside the sheet's box", () => {
    expect(isBackdropTap(true, { x: 200, y: 300 }, box)).toBe(true);
    // The sheet's own padding: the dialog is the target, but the point is inside.
    expect(isBackdropTap(true, { x: 10, y: 610 }, box)).toBe(false);
    expect(isBackdropTap(false, { x: 200, y: 300 }, box)).toBe(false);
  });
});

function encounter(encounterId: string, ownerUid: string): StoredEncounter {
  return {
    encounterId,
    ownerUid,
    startedAt: 0,
    stoppedByUser: true,
    endSent: false,
  };
}

describe("countPending", () => {
  it("counts only the signed-in user's windows", async () => {
    const windows: Record<string, number> = { a: 2, b: 5, c: 1 };
    const buffer = {
      encounters: async () => [
        encounter("a", "alice"),
        encounter("b", "bob"),
        encounter("c", "alice"),
      ],
      countWindows: async (id: string) => windows[id] ?? 0,
    };
    expect(await countPending(buffer, "alice")).toBe(3);
    expect(await countPending(buffer, "carol")).toBe(0);
  });
});
