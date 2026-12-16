import { describe, expect, it } from "vitest";
import { LINES } from "./alerts";
import {
  appLine,
  COACHING_ON_SCREEN,
  coachLine,
  degradedLine,
  logEntry,
} from "./line-output";

describe("line output", () => {
  it("shows coaching on screen in the web app", () => {
    expect(COACHING_ON_SCREEN).toBe(true);
  });

  it("keeps an app line's text and quietness", () => {
    expect(appLine({ text: LINES.start, quiet: false })).toEqual({
      text: LINES.start,
      detail: null,
      quiet: false,
    });
    expect(appLine({ text: LINES.heartbeat, quiet: true }).quiet).toBe(true);
  });

  it("shows a coaching line's source, and nothing for a safe line", () => {
    expect(
      coachLine({
        type: "coach",
        text: "You can say you don't consent to a search.",
        citation: {
          sectionId: "us-ny-nyc/consent-search",
          level: "federal",
          source: "Schneckloth v. Bustamonte",
        },
      }),
    ).toEqual({
      text: "You can say you don't consent to a search.",
      detail: "Schneckloth v. Bustamonte (federal)",
      quiet: false,
    });
    expect(
      coachLine({ type: "coach", text: "Stay calm.", citation: null }).detail,
    ).toBeNull();
  });

  it("shows the failure reason with the safe line", () => {
    expect(
      degradedLine({ text: LINES.degraded, quiet: false }, "llm_failed"),
    ).toEqual({
      text: LINES.degraded,
      detail: "Reason: llm_failed",
      quiet: false,
    });
  });

  it("logs the time, the text and the detail", () => {
    const at = new Date("2026-12-15T21:03:10.500Z");
    expect(
      logEntry(
        { text: "Stay calm.", detail: "Reason: quota", quiet: false },
        at,
      ),
    ).toBe("Line 21:03:10: Stay calm. [Reason: quota]");
    expect(
      logEntry({ text: "Still listening.", detail: null, quiet: true }, at),
    ).toBe("Line 21:03:10: Still listening.");
  });
});

describe("the safe line", () => {
  it("says that coaching stopped and recording goes on", () => {
    expect(LINES.degraded).toBe(
      "Coaching is unavailable. Rearview is still recording. Stay calm and keep your hands visible.",
    );
  });
});
