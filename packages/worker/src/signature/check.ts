import {
  SIGNATURE_MIN_MS,
  SIGNATURE_PHRASE,
  type SignatureCheck,
} from "@rearview/shared";
import { durationMs, type Pcm16 } from "../audio/wav";

/** Share of the phrase's words that must be heard, in order. Whisper drops or splits a few. */
export const MIN_COVERAGE = 0.8;

/** Below this RMS (share of full scale, about -46 dBFS) there is too little sound to check. */
export const MIN_RMS = 0.005;

/** Lowercase words without punctuation, so "Rearview." and "rearview" match. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word !== "");
}

/** Share of `expected` words that appear in `heard` in the same order (longest common subsequence). */
export function coverage(expected: string[], heard: string[]): number {
  if (expected.length === 0) return 1;
  let previous = new Array<number>(heard.length + 1).fill(0);
  for (const word of expected) {
    const current = new Array<number>(heard.length + 1).fill(0);
    for (let j = 1; j <= heard.length; j++) {
      current[j] =
        heard[j - 1] === word
          ? (previous[j - 1] ?? 0) + 1
          : Math.max(previous[j] ?? 0, current[j - 1] ?? 0);
    }
    previous = current;
  }
  return (previous[heard.length] ?? 0) / expected.length;
}

/** Root mean square of the samples, as a share of full scale (0..1). */
export function rms(pcm: Pcm16): number {
  const view = new DataView(
    pcm.data.buffer,
    pcm.data.byteOffset,
    pcm.data.byteLength,
  );
  const count = Math.floor(pcm.data.byteLength / 2);
  if (count === 0) return 0;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const sample = view.getInt16(i * 2, true) / 0x8000;
    sum += sample * sample;
  }
  return Math.sqrt(sum / count);
}

/** True when the recording is too short or too quiet to be worth sending to speech-to-text. */
export function isTooQuiet(pcm: Pcm16): boolean {
  return durationMs(pcm) < SIGNATURE_MIN_MS || rms(pcm) < MIN_RMS;
}

/** Judges what speech-to-text heard against the phrase. */
export function judgePhrase(heard: string): SignatureCheck {
  return coverage(wordsOf(SIGNATURE_PHRASE), wordsOf(heard)) >= MIN_COVERAGE
    ? "accepted"
    : "unclear";
}
