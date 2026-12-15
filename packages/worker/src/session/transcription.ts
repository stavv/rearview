import type { AudioWindowHeader } from "@rearview/shared";
import {
  concat,
  durationMs,
  encodeWav,
  type Pcm16,
  parseWav,
  tail,
} from "../audio/wav";
import type { SpeechToText } from "../speech/whisper";
import { type TimedWord, wordsInWindow } from "../speech/words";
import { previousText, saveTranscript } from "./windows";

/** Audio of the previous window prepended for STT only (never stored). */
export const STT_OVERLAP_MS = 500;

/** The last window's samples, kept in memory only, for the next window's overlap. */
export interface AudioTail {
  seq: number;
  pcm: Pcm16;
}

export interface TranscribeResult {
  /** This window's words; null when STT failed (speech unknown). */
  words: TimedWord[] | null;
  /** What the next window overlaps with. */
  tail: AudioTail | null;
}

/**
 * Flow 2, after the ack: STT with a short overlap from the previous window, keep only this
 * window's words, store the text. Never throws: a failure is logged and gives null words.
 */
export async function transcribeWindow(
  sql: SqlStorage,
  speechToText: SpeechToText,
  previous: AudioTail | null,
  header: AudioWindowHeader,
  wav: Uint8Array,
): Promise<TranscribeResult> {
  const pcm = parseWav(wav);
  if (!pcm.ok) {
    console.error(`Window ${header.seq} is not usable audio: ${pcm.error}`);
    return { words: null, tail: previous };
  }
  const before = previous?.seq === header.seq - 1 ? previous.pcm : null;
  const overlap =
    before === null
      ? { data: new Uint8Array(0) }
      : tail(before, STT_OVERLAP_MS);
  const overlapMs = durationMs(overlap);
  const next = { seq: header.seq, pcm: pcm.value };
  try {
    const words = await speechToText({
      wav: encodeWav(concat(overlap, pcm.value)),
      initialPrompt: previousText(sql, header.seq),
    });
    const kept = wordsInWindow(words, overlapMs, header);
    saveTranscript(sql, header.seq, kept, overlapMs);
    return { words: kept, tail: next };
  } catch (error) {
    console.error(`STT failed for window ${header.seq}`, error);
    return { words: null, tail: next };
  }
}
