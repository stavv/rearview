import type { OverviewItem, OverviewKind, SummaryLine } from "@rearview/shared";
import type { RunModel } from "./coach";
import { clock, NOT_TRANSCRIBED } from "./conversation";

/*
 * The Overview: questions, answers and possible issues in time order. The model points each item
 * at a numbered conversation line; the code takes the time from that line, so every item leads
 * to a real moment in the audio.
 */

const MAX_ITEMS = 40;
const MAX_ITEM_CHARS = 300;
const KINDS: readonly OverviewKind[] = ["question", "answer", "issue"];

export const OVERVIEW_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: KINDS },
          line: { type: "integer" },
          text: { type: "string" },
        },
        required: ["kind", "line", "text"],
      },
    },
  },
  required: ["items"],
} as const;

export const OVERVIEW_PROMPT = `You write an overview of a police traffic stop for the driver's lawyer. The conversation is in numbered lines, each with its time and speaker.
List items in time order. Each item has a kind, the number of the line it refers to, and one short, neutral sentence:
- "question": something the officer asked or requested.
- "answer": what the driver said in reply. Put it right after its question.
- "issue": a moment a lawyer may want to review (for example a search, a long wait, a refused request, an order with no reason given). No legal conclusions.
Use only the conversation. Speakers marked "unattributed" are unknown: never guess who spoke.
Answer in JSON.`;

export function buildOverviewMessages(
  lines: SummaryLine[],
): { role: "system" | "user"; content: string }[] {
  const conversation = lines
    .map(
      (line, i) =>
        `[${i}] (${clock(line.startMs)}) [${line.speaker}] ${line.text}`,
    )
    .join("\n");
  return [
    { role: "system", content: OVERVIEW_PROMPT },
    { role: "user", content: `CONVERSATION:\n${conversation}` },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Keeps the items that name a known kind and a real line, with that line's time. Throws only when
 * the output has no item list at all; single bad items are dropped.
 */
export function interpretOverview(
  value: unknown,
  lines: SummaryLine[],
): OverviewItem[] {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("overview has no items list");
  }
  const items: OverviewItem[] = [];
  for (const item of value.items) {
    if (!isRecord(item)) continue;
    const kind = KINDS.find((k) => k === item.kind);
    const line =
      typeof item.line === "number" && Number.isInteger(item.line)
        ? lines[item.line]
        : undefined;
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (kind === undefined || line === undefined || text === "") continue;
    items.push({
      kind,
      text: text.slice(0, MAX_ITEM_CHARS),
      tMs: line.startMs,
    });
  }
  // Stable: items at the same moment keep the model's order (a question before its answer).
  return items.sort((a, b) => a.tMs - b.tMs).slice(0, MAX_ITEMS);
}

/** One LLM call in JSON mode. Throws on any failure; the Workflow step retries it. */
export async function writeOverview(
  run: RunModel,
  model: string,
  lines: SummaryLine[],
): Promise<OverviewItem[]> {
  if (lines.every((line) => line.text === NOT_TRANSCRIBED)) return [];
  const output = await run(model, {
    messages: buildOverviewMessages(lines),
    response_format: { type: "json_schema", json_schema: OVERVIEW_SCHEMA },
    max_tokens: 1500,
    temperature: 0.1,
  });
  if (!isRecord(output)) throw new Error("overview output is not an object");
  const response = output.response;
  return interpretOverview(
    typeof response === "string" ? JSON.parse(response) : response,
    lines,
  );
}
