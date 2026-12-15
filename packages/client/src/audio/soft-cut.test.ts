import { describe, expect, it } from "vitest";
import { chooseCut, DEFAULT_SOFT_CUT, type SoftCutOptions } from "./soft-cut";

const RATE = 16_000;
const OPTIONS: SoftCutOptions = { ...DEFAULT_SOFT_CUT, sampleRate: RATE };
/** Cuts land in the middle of a 20 ms frame. */
const HALF_FRAME = 160;

/** A loud tone, with silence in the given [startMs, endMs) ranges. */
function speech(totalMs: number, quiet: [number, number][]): Float32Array {
  const samples = new Float32Array((totalMs * RATE) / 1000);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / RATE);
  }
  for (const [startMs, endMs] of quiet) {
    samples.fill(0, (startMs * RATE) / 1000, (endMs * RATE) / 1000);
  }
  return samples;
}

describe("chooseCut", () => {
  it("cuts inside the quietest moment between 4 and 6 s", () => {
    const cut = chooseCut(speech(6000, [[4400, 4480]]), OPTIONS);
    expect(cut).toBeGreaterThanOrEqual(4400 * 16);
    expect(cut).toBeLessThan(4480 * 16);
  });

  it("ignores pauses outside the 4–6 s range", () => {
    const cut = chooseCut(
      speech(6000, [
        [1000, 2000],
        [5600, 5640],
      ]),
      OPTIONS,
    );
    expect(cut).toBeGreaterThanOrEqual(5600 * 16);
    expect(cut).toBeLessThan(5640 * 16);
  });

  it("prefers 5 s when everything is equally quiet", () => {
    const cut = chooseCut(new Float32Array(6 * RATE), OPTIONS);
    expect(Math.abs(cut - 5 * RATE)).toBeLessThanOrEqual(HALF_FRAME);
  });

  it("prefers 5 s when everything is equally loud", () => {
    const flat = new Float32Array(6 * RATE).fill(0.3);
    expect(Math.abs(chooseCut(flat, OPTIONS) - 5 * RATE)).toBeLessThanOrEqual(
      HALF_FRAME,
    );
  });

  it("returns the whole buffer when it is shorter than the minimum", () => {
    expect(chooseCut(new Float32Array(3 * RATE), OPTIONS)).toBe(3 * RATE);
  });

  it("always cuts between the minimum and the maximum", () => {
    const noisy = new Float32Array(6 * RATE).map((_, i) => Math.sin(i * 7.3));
    const cut = chooseCut(noisy, OPTIONS);
    expect(cut).toBeGreaterThanOrEqual(4 * RATE);
    expect(cut).toBeLessThanOrEqual(6 * RATE);
  });
});
