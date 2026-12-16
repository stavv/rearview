import type { Speaker } from "@rearview/shared";
import { parseJsonReply } from "../ai/json-reply";
import type { RunModel } from "../ai/run-model";
import { isRecord } from "../lib/guards";
import { SPEAKERS } from "../summary/grouping-prompt";
import { SIGNATURE_VOICE } from "./voices";

/*
 * Names the voices the speaker-separating model found. The signature's voice is the user
 * without asking. The LLM names each other voice once, from what that voice said, instead of
 * guessing line by line.
 */

export const NAMING_SCHEMA = {
  type: "object",
  properties: {
    voices: {
      type: "array",
      // Without it Llama 3.3 can answer {"voices":[]}. We only ask when there is a voice to name.
      minItems: 1,
      items: {
        type: "object",
        properties: {
          voice: { type: "string" },
          speaker: { type: "string", enum: SPEAKERS },
        },
        required: ["voice", "speaker"],
      },
    },
  },
  required: ["voices"],
} as const;

export const NAMING_PROMPT = `You read a police traffic stop recording that a speech model split by voice. Each voice has an ID and what it said.
For each voice in OTHER VOICES, say who it is: "officer" (a police officer), "user" (the driver) or "unattributed" (anyone else, or when the words don't make it clear).
Never guess. If you are not sure, answer "unattributed".
Answer in JSON, one entry per voice: {"voices":[{"voice":"<ID>","speaker":"officer"}]}`;

export function buildNamingMessages(
  samples: { voice: string; text: string }[],
): { role: "system" | "user"; content: string }[] {
  const driver = samples.find((s) => s.voice === SIGNATURE_VOICE);
  const others = samples.filter((s) => s.voice !== SIGNATURE_VOICE);
  const parts = [];
  if (driver !== undefined) {
    parts.push(
      `THE DRIVER (matched by the driver's recorded voice):\n${driver.text}`,
    );
  }
  parts.push(
    `OTHER VOICES:\n${others.map((s) => `[${s.voice}] ${s.text}`).join("\n")}`,
  );
  return [
    { role: "system", content: NAMING_PROMPT },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/** The model's names for the asked voices; a voice it skipped or misnamed stays unattributed. */
export function interpretNaming(
  value: unknown,
  asked: string[],
): Record<string, Speaker> {
  if (!isRecord(value) || !Array.isArray(value.voices)) {
    throw new Error("naming has no voices list");
  }
  const names: Record<string, Speaker> = {};
  for (const entry of value.voices) {
    if (!isRecord(entry) || typeof entry.voice !== "string") continue;
    const speaker = SPEAKERS.find((s) => s === entry.speaker);
    if (asked.includes(entry.voice) && speaker !== undefined) {
      names[entry.voice] = speaker;
    }
  }
  if (Object.keys(names).length === 0) {
    throw new Error("naming named none of the voices");
  }
  return names;
}

/**
 * One LLM call in JSON mode. Throws on any failure; the Workflow step retries it. With no
 * voice to name it makes no call.
 */
export async function nameVoices(
  run: RunModel,
  model: string,
  samples: { voice: string; text: string }[],
): Promise<Record<string, Speaker>> {
  const asked = samples
    .map((s) => s.voice)
    .filter((voice) => voice !== SIGNATURE_VOICE);
  if (asked.length === 0) return {};
  const output = await run(model, {
    messages: buildNamingMessages(samples),
    response_format: { type: "json_schema", json_schema: NAMING_SCHEMA },
    max_tokens: 512,
    temperature: 0,
  });
  if (!isRecord(output)) throw new Error("naming output is not an object");
  return interpretNaming(parseJsonReply(output.response), asked);
}
