/*
 * Moving through the voice signature lines while recording: Next goes on, Done (Next on the
 * last line) ends the recording, Back shows the previous line. Kept apart from the screen so it
 * can be tested without a DOM.
 */

/** What a tap on Next does. */
export type NextStep = { kind: "line"; line: number } | { kind: "done" };

export function nextStep(line: number, lineCount: number): NextStep {
  return line >= lineCount - 1
    ? { kind: "done" }
    : { kind: "line", line: line + 1 };
}

/** The line after a tap on Back; it stays on the first line. */
export function previousLine(line: number): number {
  return Math.max(0, line - 1);
}

/** The main button's label: Next, then Done on the last line. */
export function nextLabel(line: number, lineCount: number): "Next" | "Done" {
  return nextStep(line, lineCount).kind === "done" ? "Done" : "Next";
}

/** Back is shown from the second line on. */
export function canGoBack(line: number): boolean {
  return line > 0;
}
