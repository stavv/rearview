import type { RunModel } from "./coach";
import type { SttWord } from "./transcript";

export interface SttRequest {
  wav: Uint8Array;
  /** The previous window's last sentence; helps Whisper keep names and context. */
  initialPrompt: string | null;
}

/** Speech-to-text as the session needs it. Tests pass a fake. */
export type SpeechToText = (request: SttRequest) => Promise<SttWord[]>;

/** Workers AI Whisper. `vad_filter` stays off: windows are short and cut at quiet points already. */
export function workersAiSpeechToText(
  run: RunModel,
  model: string,
): SpeechToText {
  return async ({ wav, initialPrompt }) => {
    const output = await run(model, {
      audio: toBase64(wav),
      task: "transcribe",
      language: "en",
      vad_filter: false,
      ...(initialPrompt === null ? {} : { initial_prompt: initialPrompt }),
    });
    return wordsFromWhisper(output);
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A timed piece of Whisper output in ms, or null when a field is missing or the wrong type. */
function timed(text: unknown, start: unknown, end: unknown): SttWord | null {
  if (
    typeof text !== "string" ||
    typeof start !== "number" ||
    typeof end !== "number"
  )
    return null;
  return { text, startMs: start * 1000, endMs: end * 1000 };
}

/**
 * Flattens Whisper's output (`segments[].words[]`, times in seconds) into words with times in ms.
 * A segment without word times counts as one word spanning the segment, so it still gets placed
 * by its midpoint. Output is narrowed from `unknown`: the model ID is configuration, not a type.
 */
export function wordsFromWhisper(output: unknown): SttWord[] {
  if (!isRecord(output) || typeof output.text !== "string") {
    throw new Error("Whisper output has no text");
  }
  const segments = Array.isArray(output.segments) ? output.segments : [];
  const words: SttWord[] = [];
  for (const segment of segments) {
    if (!isRecord(segment)) continue;
    const segmentWords = Array.isArray(segment.words) ? segment.words : [];
    if (segmentWords.length === 0) {
      const whole = timed(segment.text, segment.start, segment.end);
      if (whole !== null) words.push(whole);
      continue;
    }
    for (const word of segmentWords) {
      const one = isRecord(word)
        ? timed(word.word, word.start, word.end)
        : null;
      if (one !== null) words.push(one);
    }
  }
  if (words.length === 0 && output.text.trim() !== "") {
    throw new Error("Whisper returned text without any timings");
  }
  return words;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
