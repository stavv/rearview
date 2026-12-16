import type { RunModel } from "../ai/run-model";
import { isRecord } from "../lib/guards";

/** A word as the speaker-separating model heard it. Times in ms from the file's start. */
export interface DiarizedWord {
  startMs: number;
  endMs: number;
  /** Voice number, from 0. Numbers mean nothing across separate calls. */
  speaker: number;
}

/**
 * Deepgram nova-3 on Workers AI with `diarize`: each word gets a voice number. Only the voice
 * numbers and times are used; the words of the summary still come from Whisper.
 */
export async function diarize(
  run: RunModel,
  model: string,
  audio: ReadableStream<Uint8Array>,
): Promise<DiarizedWord[]> {
  const output = await run(model, {
    audio: { body: audio, contentType: "audio/wav" },
    diarize: true,
    language: "en",
  });
  return diarizedWords(output);
}

/** Reads `results.channels[0].alternatives[0].words[]` (times in seconds). */
export function diarizedWords(output: unknown): DiarizedWord[] {
  const channel =
    isRecord(output) && isRecord(output.results)
      ? firstOf(output.results.channels)
      : undefined;
  const alternative = isRecord(channel)
    ? firstOf(channel.alternatives)
    : undefined;
  if (!isRecord(alternative) || !Array.isArray(alternative.words)) {
    throw new Error("diarization output has no words list");
  }
  const words: DiarizedWord[] = [];
  for (const word of alternative.words) {
    if (
      isRecord(word) &&
      typeof word.start === "number" &&
      typeof word.end === "number" &&
      typeof word.speaker === "number"
    ) {
      words.push({
        startMs: word.start * 1000,
        endMs: word.end * 1000,
        speaker: word.speaker,
      });
    }
  }
  if (words.length === 0 && alternative.words.length > 0) {
    throw new Error("diarization output has words without voice numbers");
  }
  return words;
}

function firstOf(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : undefined;
}
