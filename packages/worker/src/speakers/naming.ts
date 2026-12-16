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

/**
 * Names the other voices may get. When the signature matched a voice, that voice is the driver,
 * so no other voice may be "user". Without a match the LLM may still name the driver from what
 * they said (the owner's choice: a more useful summary over a stricter one).
 */
export function namesForOthers(driverMatched: boolean): readonly Speaker[] {
  return driverMatched ? ["officer", "unattributed"] : SPEAKERS;
}

export function namingSchema(names: readonly Speaker[]) {
  return {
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
            speaker: { type: "string", enum: names },
          },
          required: ["voice", "speaker"],
        },
      },
    },
    required: ["voices"],
  } as const;
}

const NAME_MEANINGS: Record<Speaker, string> = {
  officer: '"officer" (a police officer)',
  user: '"user" (the driver)',
  unattributed:
    '"unattributed" (anyone else, or when the words don\'t make it clear)',
};

export function namingPrompt(names: readonly Speaker[]): string {
  return `You read a police traffic stop recording that a speech model split by voice. Each voice has an ID and what it said.
For each voice in OTHER VOICES, say who it is: ${names.map((name) => NAME_MEANINGS[name]).join(" or ")}.
Never guess. If you are not sure, answer "unattributed".
Answer in JSON, one entry per voice: {"voices":[{"voice":"<ID>","speaker":"officer"}]}`;
}

export function buildNamingMessages(
  samples: { voice: string; text: string }[],
): { role: "system" | "user"; content: string }[] {
  const driver = samples.find((s) => s.voice === SIGNATURE_VOICE);
  const names = namesForOthers(driver !== undefined);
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
    { role: "system", content: namingPrompt(names) },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/** The model's names for the asked voices; a voice it skipped or misnamed stays unattributed. */
export function interpretNaming(
  value: unknown,
  asked: string[],
  names: readonly Speaker[],
): Record<string, Speaker> {
  if (!isRecord(value) || !Array.isArray(value.voices)) {
    throw new Error("naming has no voices list");
  }
  const named: Record<string, Speaker> = {};
  for (const entry of value.voices) {
    if (!isRecord(entry) || typeof entry.voice !== "string") continue;
    const speaker = names.find((s) => s === entry.speaker);
    if (asked.includes(entry.voice) && speaker !== undefined) {
      named[entry.voice] = speaker;
    }
  }
  if (Object.keys(named).length === 0) {
    throw new Error("naming named none of the voices");
  }
  return named;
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
  const names = namesForOthers(
    samples.some((s) => s.voice === SIGNATURE_VOICE),
  );
  const output = await run(model, {
    messages: buildNamingMessages(samples),
    response_format: { type: "json_schema", json_schema: namingSchema(names) },
    max_tokens: 512,
    temperature: 0,
  });
  if (!isRecord(output)) throw new Error("naming output is not an object");
  return interpretNaming(parseJsonReply(output.response), asked, names);
}
