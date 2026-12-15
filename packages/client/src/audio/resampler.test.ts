import { describe, expect, it } from "vitest";
import { Resampler } from "./resampler";

function totalLength(resampler: Resampler, input: Float32Array, chunk: number) {
  let length = 0;
  for (let i = 0; i < input.length; i += chunk) {
    length += resampler.process(input.subarray(i, i + chunk)).length;
  }
  return length;
}

describe("Resampler", () => {
  it("turns 1 s at 48 kHz into 1 s at 16 kHz", () => {
    const out = new Resampler(48_000, 16_000).process(
      new Float32Array(48_000).fill(0.5),
    );
    expect(out.length).toBe(16_000);
    expect(out.every((s) => Math.abs(s - 0.5) < 1e-6)).toBe(true);
  });

  it("handles a non-integer ratio (44.1 kHz) without drift", () => {
    const length = totalLength(
      new Resampler(44_100, 16_000),
      new Float32Array(44_100 * 60),
      128,
    );
    expect(Math.abs(length - 16_000 * 60)).toBeLessThanOrEqual(1);
  });

  it("gives the same output whatever the chunk size", () => {
    const input = new Float32Array(9_000).map((_, i) => Math.sin(i / 10));
    const whole = new Resampler(48_000, 16_000).process(input);
    const chunked: number[] = [];
    const resampler = new Resampler(48_000, 16_000);
    for (let i = 0; i < input.length; i += 128) {
      chunked.push(...resampler.process(input.subarray(i, i + 128)));
    }
    expect(chunked.length).toBe(whole.length);
    chunked.forEach((s, i) => {
      expect(s).toBeCloseTo(whole[i] ?? Number.NaN, 6);
    });
  });

  it("passes 16 kHz through unchanged", () => {
    const input = new Float32Array([0.1, -0.2, 0.3]);
    expect([...new Resampler(16_000, 16_000).process(input)]).toEqual([
      ...input,
    ]);
  });

  it("rejects a zero rate", () => {
    expect(() => new Resampler(0, 16_000)).toThrow(RangeError);
  });
});
