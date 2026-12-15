import type { SttWord } from "./transcript";

export interface SttRequest {
  wav: Uint8Array;
  /** The previous window's last sentence; helps Whisper keep names and context. */
  initialPrompt: string | null;
}

/** Speech-to-text as the session needs it. Tests pass a fake. */
export type SpeechToText = (request: SttRequest) => Promise<SttWord[]>;

type WhisperOutput = Ai_Cf_Openai_Whisper_Large_V3_Turbo_Output;

/** Workers AI Whisper. `vad_filter` stays off: windows are short and cut at quiet points already. */
export function workersAiSpeechToText(
  ai: Ai,
  model: Env["STT_MODEL"],
): SpeechToText {
  return async ({ wav, initialPrompt }) => {
    const output = await ai.run(model, {
      audio: toBase64(wav),
      task: "transcribe",
      language: "en",
      vad_filter: false,
      ...(initialPrompt === null ? {} : { initial_prompt: initialPrompt }),
    });
    return wordsFromWhisper(output);
  };
}

/**
 * Flattens Whisper's segments into words with times in ms. A segment without word times counts as
 * one word spanning the segment, so it still gets placed by its midpoint.
 */
export function wordsFromWhisper(output: WhisperOutput): SttWord[] {
  const words: SttWord[] = [];
  for (const segment of output.segments ?? []) {
    const segmentWords = segment.words ?? [];
    if (segmentWords.length === 0) {
      if (
        segment.text !== undefined &&
        segment.start !== undefined &&
        segment.end !== undefined
      ) {
        words.push({
          text: segment.text,
          startMs: segment.start * 1000,
          endMs: segment.end * 1000,
        });
      }
      continue;
    }
    for (const word of segmentWords) {
      if (
        word.word === undefined ||
        word.start === undefined ||
        word.end === undefined
      )
        continue;
      words.push({
        text: word.word,
        startMs: word.start * 1000,
        endMs: word.end * 1000,
      });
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
