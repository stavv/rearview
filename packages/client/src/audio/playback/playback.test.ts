import type { CoachingLine, SummaryLine } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { transcriptItems } from "../../screens/summary/transcript-items";
import {
  activeLineIndex,
  playableWindows,
  positionMs,
  windowIndexAt,
} from "./timeline";

function line(startMs: number, endMs: number): SummaryLine {
  return { startMs, endMs, speaker: "officer", text: `at ${startMs}` };
}

const audio = [
  { seq: 0, startMs: 0, endMs: 5000 },
  { seq: 1, startMs: 5000, endMs: 10_000 },
  // seq 2 never reached the server
  { seq: 3, startMs: 15_000, endMs: 20_000 },
  { seq: 4, startMs: 20_000, endMs: 25_000 },
];

describe("playableWindows", () => {
  it("plays silent windows but skips those after the last line", () => {
    expect(
      playableWindows(audio, [line(1000, 2000), line(16_000, 19_000)]).map(
        (w) => w.seq,
      ),
    ).toEqual([0, 1, 3]);
  });

  it("plays everything when there are no lines", () => {
    expect(playableWindows(audio, []).map((w) => w.seq)).toEqual([0, 1, 3, 4]);
  });
});

describe("windowIndexAt", () => {
  it("finds the window holding a time, or the next one after a gap", () => {
    expect(windowIndexAt(audio, 0)).toBe(0);
    expect(windowIndexAt(audio, 7200)).toBe(1);
    expect(windowIndexAt(audio, 12_000)).toBe(2);
    expect(windowIndexAt(audio, 30_000)).toBe(-1);
  });
});

describe("positionMs", () => {
  // Playback began 2.5 s into the window at 5 s, then went on to the window at 15 s.
  const scheduled = [
    { startS: 10, endS: 12.5, encStartMs: 7500 },
    { startS: 12.5, endS: 17.5, encStartMs: 15_000 },
  ];

  it("maps the playhead to encounter time, across a missing window", () => {
    expect(positionMs([], 3)).toBeNull();
    expect(positionMs(scheduled, 5)).toBe(7500);
    expect(positionMs(scheduled, 11)).toBe(8500);
    expect(positionMs(scheduled, 13.5)).toBe(16_000);
    expect(positionMs(scheduled, 99)).toBe(20_000);
  });
});

describe("activeLineIndex", () => {
  const lines = [line(1000, 3000), line(6000, 9000)];

  it("keeps the last line lit through a pause", () => {
    expect(activeLineIndex(lines, 500)).toBeNull();
    expect(activeLineIndex(lines, 1000)).toBe(0);
    expect(activeLineIndex(lines, 4500)).toBe(0);
    expect(activeLineIndex(lines, 6000)).toBe(1);
  });
});

describe("transcriptItems", () => {
  it("interleaves coaching with spoken lines by time, spoken first on a tie", () => {
    const coach = (tMs: number): CoachingLine => ({
      tMs,
      text: `coach ${tMs}`,
      citation: null,
    });
    const items = transcriptItems(
      [line(0, 1000), line(5000, 6000), line(10_000, 11_000)],
      [coach(7000), coach(10_000), coach(12_000)],
    );
    expect(
      items.map((item) =>
        item.kind === "spoken" ? `s${item.index}` : `c${item.line.tMs}`,
      ),
    ).toEqual(["s0", "s1", "c7000", "s2", "c10000", "c12000"]);
  });
});
