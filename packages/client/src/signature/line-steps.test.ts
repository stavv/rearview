import { SIGNATURE_LINES, SIGNATURE_PHRASE } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { canGoBack, nextLabel, nextStep, previousLine } from "./line-steps";

describe("voice signature line steps", () => {
  it("Next moves through the lines, then Done ends on the last", () => {
    expect(nextStep(0, 5)).toEqual({ kind: "line", line: 1 });
    expect(nextStep(3, 5)).toEqual({ kind: "line", line: 4 });
    expect(nextStep(4, 5)).toEqual({ kind: "done" });
  });

  it("labels the button Next, then Done on the last line", () => {
    expect(nextLabel(0, 5)).toBe("Next");
    expect(nextLabel(3, 5)).toBe("Next");
    expect(nextLabel(4, 5)).toBe("Done");
  });

  it("Back goes to the previous line and never before the first", () => {
    expect(previousLine(3)).toBe(2);
    expect(previousLine(1)).toBe(0);
    expect(previousLine(0)).toBe(0);
    expect(canGoBack(0)).toBe(false);
    expect(canGoBack(1)).toBe(true);
  });

  it("walks every line once with Next before Done", () => {
    const seen: number[] = [0];
    let step = nextStep(0, SIGNATURE_LINES.length);
    while (step.kind === "line") {
      seen.push(step.line);
      step = nextStep(step.line, SIGNATURE_LINES.length);
    }
    expect(seen).toEqual([0, 1, 2, 3, 4]);
  });

  it("the server checks the same words the screen shows", () => {
    expect(SIGNATURE_PHRASE).toBe(SIGNATURE_LINES.join(" "));
  });
});
