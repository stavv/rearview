import { describe, expect, it } from "vitest";
import { DEFAULT_SOFT_CUT } from "./soft-cut";
import { type AudioWindow, Windower } from "./windower";

const RATE = 16_000;

function windower(): Windower {
  return new Windower({ ...DEFAULT_SOFT_CUT, sampleRate: RATE });
}

function feed(w: Windower, seconds: number, chunk = 1_000): AudioWindow[] {
  const windows: AudioWindow[] = [];
  const total = seconds * RATE;
  for (let i = 0; i < total; i += chunk) {
    const samples = new Float32Array(Math.min(chunk, total - i));
    for (let j = 0; j < samples.length; j++) {
      samples[j] = Math.sin((i + j) / 3);
    }
    windows.push(...w.push(samples));
  }
  return windows;
}

describe("Windower", () => {
  it("emits nothing before 6 s are buffered", () => {
    expect(feed(windower(), 5.9)).toEqual([]);
  });

  it("numbers windows from 0 and keeps them between 4 and 6 s", () => {
    const windows = feed(windower(), 60);
    expect(windows.length).toBeGreaterThanOrEqual(10);
    windows.forEach((window, i) => {
      expect(window.seq).toBe(i);
      expect(window.samples.length).toBeGreaterThanOrEqual(4 * RATE);
      expect(window.samples.length).toBeLessThanOrEqual(6 * RATE);
    });
  });

  it("leaves no gaps and no overlap, in samples and in ms", () => {
    const w = windower();
    const windows = feed(w, 47.3, 128);
    const last = w.flush();
    if (last) windows.push(last);
    const totalSamples = windows.reduce((n, x) => n + x.samples.length, 0);
    expect(totalSamples).toBe(47.3 * RATE);
    expect(windows[0]?.tStartMs).toBe(0);
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i]?.tStartMs).toBe(windows[i - 1]?.tEndMs);
    }
    expect(windows.at(-1)?.tEndMs).toBe(47_300);
    for (const window of windows) {
      expect(window.tEndMs).toBeGreaterThan(window.tStartMs);
      expect(Number.isInteger(window.tStartMs)).toBe(true);
    }
  });

  it("keeps the audio in order across cuts", () => {
    const w = windower();
    const input = new Float32Array(13 * RATE).map((_, i) => i / (13 * RATE));
    const windows = w.push(input);
    const last = w.flush();
    if (last) windows.push(last);
    const joined = new Float32Array(input.length);
    let offset = 0;
    for (const window of windows) {
      joined.set(window.samples, offset);
      offset += window.samples.length;
    }
    expect(joined).toEqual(input);
  });

  it("flush cuts a short final window and continues the numbering", () => {
    const w = windower();
    const windows = feed(w, 7);
    const last = w.flush();
    expect(last?.seq).toBe(windows.length);
    expect(last?.tStartMs).toBe(windows.at(-1)?.tEndMs);
    expect(last?.tEndMs).toBe(7_000);
    expect(w.flush()).toBeNull();
  });

  it("drops a final tail shorter than 1 ms", () => {
    const w = windower();
    w.push(new Float32Array(10));
    expect(w.flush()).toBeNull();
  });
});
