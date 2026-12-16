import type { Pcm16 } from "../../src/audio/wav";

/** A 440 Hz sine of `ms` at 16 kHz, peak `amplitude` (share of full scale). */
export function tone(ms: number, amplitude: number): Pcm16 {
  const count = Math.round(ms * 16);
  const data = new Uint8Array(count * 2);
  const view = new DataView(data.buffer);
  for (let i = 0; i < count; i++) {
    const sample = amplitude * Math.sin((2 * Math.PI * 440 * i) / 16_000);
    view.setInt16(i * 2, Math.round(sample * 0x7fff), true);
  }
  return { data };
}

/** `ms` of samples that all hold `value`, so tests can see where each window landed. */
export function filled(ms: number, value: number): Pcm16 {
  const count = Math.round(ms * 16);
  const data = new Uint8Array(count * 2);
  const view = new DataView(data.buffer);
  for (let i = 0; i < count; i++) view.setInt16(i * 2, value, true);
  return { data };
}
