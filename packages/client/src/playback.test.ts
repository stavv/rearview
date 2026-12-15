import type { SummaryLine } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { activeLineSeq, playbackSeqs, seqAt } from "./playback";

function line(seq: number): SummaryLine {
  return { seq, tStartMs: seq * 5000, speaker: "officer", text: `line ${seq}` };
}

describe("playbackSeqs", () => {
  it("covers every window up to the last line, silent ones included", () => {
    expect(playbackSeqs([line(1), line(4)])).toEqual([0, 1, 2, 3, 4]);
  });

  it("is empty without lines", () => {
    expect(playbackSeqs([])).toEqual([]);
  });
});

describe("seqAt", () => {
  const windows = [
    { seq: 0, startS: 10, endS: 15 },
    { seq: 2, startS: 15, endS: 20 },
  ];

  it("finds the window under the playhead", () => {
    expect(seqAt(windows, 10)).toBe(0);
    expect(seqAt(windows, 14.99)).toBe(0);
    expect(seqAt(windows, 15)).toBe(2);
  });

  it("is null before, after and between windows", () => {
    expect(seqAt(windows, 9)).toBeNull();
    expect(seqAt(windows, 20)).toBeNull();
    expect(
      seqAt(
        [
          { seq: 0, startS: 0, endS: 1 },
          { seq: 1, startS: 2, endS: 3 },
        ],
        1.5,
      ),
    ).toBeNull();
  });
});

describe("activeLineSeq", () => {
  it("keeps the last line lit through silent windows", () => {
    expect(activeLineSeq([0, 3], 0)).toBe(0);
    expect(activeLineSeq([0, 3], 2)).toBe(0);
    expect(activeLineSeq([0, 3], 3)).toBe(3);
  });

  it("lights nothing before the first line or with no window playing", () => {
    expect(activeLineSeq([2], 1)).toBeNull();
    expect(activeLineSeq([2], null)).toBeNull();
  });
});
