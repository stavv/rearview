import { describe, expect, it } from "vitest";
import { meterLevel, rmsOf } from "./voice-recorder";

describe("voice recorder meter", () => {
  it("measures RMS", () => {
    expect(rmsOf(new Float32Array([]))).toBe(0);
    expect(rmsOf(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
  });

  it("maps level on a dB scale from -60 dB (empty) to -10 dB (full)", () => {
    expect(meterLevel(0)).toBe(0);
    expect(meterLevel(0.0005)).toBe(0);
    expect(meterLevel(10 ** (-35 / 20))).toBeCloseTo(0.5);
    expect(meterLevel(0.9)).toBe(1);
  });
});
