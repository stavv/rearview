import type { OverviewItem, OverviewKind, SummaryLine } from "@rearview/shared";
import { parseJsonReply } from "../ai/json-reply";
import type { RunModel } from "../ai/run-model";
import { isRecord } from "../lib/guards";
import { buildOverviewMessages } from "./overview-prompt";
import { NOT_TRANSCRIBED } from "./types";

/*
 * The Overview: questions, answers and possible issues in time order. The model points each item
 * at a numbered conversation line; the code takes the time from that line, so every item leads
 * to a real moment in the audio.
 */

const MAX_ITEMS = 40;

const MAX_ITEM_CHARS = 300;

export const KINDS: readonly OverviewKind[] = ["question", "answer", "issue"];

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

/**
 * One LLM call. Not in JSON mode: with a schema, Llama 3.3 answers {"items":[]}, and forcing at
 * least one item makes it invent issues. The prompt shows the format, and interpretOverview checks
 * every item. Throws on any failure; the Workflow step retries it.
 */
export async function writeOverview(
  run: RunModel,
  model: string,
  lines: SummaryLine[],
): Promise<OverviewItem[]> {
  if (lines.every((line) => line.text === NOT_TRANSCRIBED)) return [];
  const output = await run(model, {
    messages: buildOverviewMessages(lines),
    max_tokens: 1500,
    temperature: 0.1,
  });
  if (!isRecord(output)) throw new Error("overview output is not an object");
  return interpretOverview(parseJsonReply(output.response), lines);
}
