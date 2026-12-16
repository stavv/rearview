import { durationMs, type Pcm16, SAMPLE_RATE, wavHeader } from "../audio/wav";
import type { LogRow } from "../summary/types";

/*
 * Builds the audio for one speaker-separation call: the voice signature, a short silence, then
 * the stop's windows back to back in time order. Windows never overlap, so joining them gives
 * the recording as it was. A missing window becomes silence of the same length, so times in
 * the file still map to times in the stop. The file is streamed one window at a time.
 */

/** Silence between the signature and the stop, so their words don't run together. */
export const SIGNATURE_GAP_MS = 1000;

/** The longest part of a stop sent in one call, when the whole stop is refused. */
export const PART_MS = 5 * 60_000;

/** Biggest block of silence made at once. */
const SILENCE_CHUNK_BYTES = 64 * 1024;

/** A stretch of the stop sent in one call. Times are from encounter start. */
export interface AudioPart {
  startMs: number;
  endMs: number;
  rows: Pick<LogRow, "seq" | "tStartMs" | "tEndMs">[];
}

/** Reads one stored window; null when it is missing or unreadable (it becomes silence). */
export type ReadWindow = (seq: number) => Promise<Pcm16 | null>;

/** Where things are in a part's file, in ms from the file's start. */
export interface PartLayout {
  /** Words that start before this belong to the signature. */
  signatureCutMs: number;
  /** File time of the part's first moment (`AudioPart.startMs`). */
  stopOffsetMs: number;
}

function sampleAt(ms: number): number {
  return Math.round((ms * SAMPLE_RATE) / 1000);
}

function byRow(rows: AudioPart["rows"]): AudioPart["rows"] {
  return [...rows].sort((a, b) => a.tStartMs - b.tStartMs);
}

/** The whole stop as one part; null when no window was stored. */
export function wholeStop(rows: AudioPart["rows"]): AudioPart | null {
  const sorted = byRow(rows);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) return null;
  return { startMs: first.tStartMs, endMs: last.tEndMs, rows: sorted };
}

/** The stop cut at window edges into parts of at most `partMs` (a longer window gets its own). */
export function partsOf(
  rows: AudioPart["rows"],
  partMs: number = PART_MS,
): AudioPart[] {
  const parts: AudioPart[] = [];
  for (const row of byRow(rows)) {
    const current = parts[parts.length - 1];
    if (current !== undefined && row.tEndMs - current.startMs <= partMs) {
      current.rows.push(row);
      current.endMs = row.tEndMs;
    } else {
      parts.push({ startMs: row.tStartMs, endMs: row.tEndMs, rows: [row] });
    }
  }
  return parts;
}

export function layoutOf(signature: Pcm16 | null): PartLayout {
  if (signature === null) return { signatureCutMs: 0, stopOffsetMs: 0 };
  const signatureMs = durationMs(signature);
  return {
    signatureCutMs: signatureMs + SIGNATURE_GAP_MS / 2,
    stopOffsetMs: signatureMs + SIGNATURE_GAP_MS,
  };
}

function* silence(bytes: number): Generator<Uint8Array> {
  for (let left = bytes; left > 0; left -= SILENCE_CHUNK_BYTES) {
    yield new Uint8Array(Math.min(left, SILENCE_CHUNK_BYTES));
  }
}

/** Sample data bytes of the part's file, header excluded. */
export function dataBytesOf(part: AudioPart, signature: Pcm16 | null): number {
  const signatureBytes =
    signature === null
      ? 0
      : signature.data.length -
        (signature.data.length % 2) +
        sampleAt(SIGNATURE_GAP_MS) * 2;
  return signatureBytes + (sampleAt(part.endMs) - sampleAt(part.startMs)) * 2;
}

/** The part's file, chunk by chunk: header, signature and gap, then each window in its slot. */
export async function* partChunks(
  part: AudioPart,
  signature: Pcm16 | null,
  readWindow: ReadWindow,
): AsyncGenerator<Uint8Array> {
  yield wavHeader(dataBytesOf(part, signature));
  if (signature !== null) {
    yield signature.data.subarray(
      0,
      signature.data.length - (signature.data.length % 2),
    );
    yield* silence(sampleAt(SIGNATURE_GAP_MS) * 2);
  }
  let cursor = sampleAt(part.startMs);
  for (const row of part.rows) {
    const from = sampleAt(row.tStartMs);
    const to = sampleAt(row.tEndMs);
    if (from > cursor) yield* silence((from - cursor) * 2);
    const start = Math.max(from, cursor);
    if (to <= start) continue;
    const slotBytes = (to - start) * 2;
    const pcm = await readWindow(row.seq);
    const samples =
      pcm?.data.subarray((start - from) * 2, (start - from) * 2 + slotBytes) ??
      new Uint8Array(0);
    // A window a few samples off its declared length is padded or cut to fit its slot.
    const whole = samples.subarray(0, samples.length - (samples.length % 2));
    if (whole.length > 0) yield whole;
    yield* silence(slotBytes - whole.length);
    cursor = to;
  }
  const end = sampleAt(part.endMs);
  if (end > cursor) yield* silence((end - cursor) * 2);
}

/**
 * The part's file as a stream of known length (the model needs the length up front). `done`
 * rejects if building it failed; a byte count that doesn't match the header fails too.
 */
export function partAudio(
  part: AudioPart,
  signature: Pcm16 | null,
  readWindow: ReadWindow,
): { stream: ReadableStream<Uint8Array>; done: Promise<void> } {
  const chunks = partChunks(part, signature, readWindow);
  const source = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done === true) controller.close();
      else controller.enqueue(next.value);
    },
  });
  const sized = new FixedLengthStream(44 + dataBytesOf(part, signature));
  return { stream: sized.readable, done: source.pipeTo(sized.writable) };
}
