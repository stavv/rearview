import type { SummaryLine } from "@rearview/shared";
import type { RunModel } from "./coach";

/** What the LLM writes; the timeline comes from the log, not from the model. */
export interface WrittenSummary {
  questionsAsked: string[];
  answersGiven: string[];
  possibleIssues: string[];
}

/** Shown in the timeline for audio that has no transcript, so a lawyer knows to listen. */
export const NOT_TRANSCRIBED = "[audio not transcribed]";

const MAX_ITEMS = 20;
const MAX_ITEM_CHARS = 300;

export interface LogRow {
  seq: number;
  tStartMs: number;
  speaker: SummaryLine["speaker"];
  text: string | null;
}

/** Timeline lines from the log: silent windows left out, untranscribed ones marked. */
export function timelineOf(rows: LogRow[]): SummaryLine[] {
  return rows
    .filter((row) => row.text !== "")
    .map((row) => ({
      seq: row.seq,
      tStartMs: row.tStartMs,
      speaker: row.speaker,
      text: row.text ?? NOT_TRANSCRIBED,
    }));
}

/** `m:ss` from encounter start. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    questions_asked: { type: "array", items: { type: "string" } },
    answers_given: { type: "array", items: { type: "string" } },
    possible_issues: { type: "array", items: { type: "string" } },
  },
  required: ["questions_asked", "answers_given", "possible_issues"],
} as const;

export const SUMMARY_PROMPT = `You write a factual summary of a police traffic stop transcript for the driver's lawyer.
Use only the transcript. Start every item with its [m:ss] timestamp. Speakers marked "unattributed" are unknown: never guess who spoke.
- "questions_asked": what the officer asked or requested, in order.
- "answers_given": what the driver said in reply, in order.
- "possible_issues": moments a lawyer may want to review (for example a search, a long wait, a refused request), phrased neutrally. No legal conclusions.
Answer in JSON.`;

export function buildSummaryMessages(
  timeline: SummaryLine[],
): { role: "system" | "user"; content: string }[] {
  const transcript = timeline
    .map((line) => `[${clock(line.tStartMs)}] [${line.speaker}] ${line.text}`)
    .join("\n");
  return [
    { role: "system", content: SUMMARY_PROMPT },
    { role: "user", content: `TRANSCRIPT:\n${transcript}` },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, field: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    throw new Error(`summary field ${field} is not a list of strings`);
  }
  return value
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .slice(0, MAX_ITEMS)
    .map((item) => item.slice(0, MAX_ITEM_CHARS));
}

export function interpretSummary(value: unknown): WrittenSummary {
  if (!isRecord(value)) throw new Error("summary is not an object");
  return {
    questionsAsked: stringList(value.questions_asked, "questions_asked"),
    answersGiven: stringList(value.answers_given, "answers_given"),
    possibleIssues: stringList(value.possible_issues, "possible_issues"),
  };
}

/** One LLM call in JSON mode. Throws on any failure; the Workflow step retries it. */
export async function writeSummary(
  run: RunModel,
  model: string,
  timeline: SummaryLine[],
): Promise<WrittenSummary> {
  if (timeline.every((line) => line.text === NOT_TRANSCRIBED)) {
    return { questionsAsked: [], answersGiven: [], possibleIssues: [] };
  }
  const output = await run(model, {
    messages: buildSummaryMessages(timeline),
    response_format: { type: "json_schema", json_schema: SUMMARY_SCHEMA },
    max_tokens: 1200,
    temperature: 0.1,
  });
  if (!isRecord(output)) throw new Error("summary output is not an object");
  const response = output.response;
  return interpretSummary(
    typeof response === "string" ? JSON.parse(response) : response,
  );
}
