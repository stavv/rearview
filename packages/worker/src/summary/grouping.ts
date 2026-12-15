import type { RunModel } from "../ai/run-model";
import { isRecord } from "../lib/guards";
import {
  buildGroupingMessages,
  GROUPING_SCHEMA,
  SPEAKERS,
} from "./grouping-prompt";
import type { Group, Piece } from "./types";

/** Checks the model's lines cover pieces 0..count-1 once, in order. Throws otherwise. */
export function interpretGrouping(value: unknown, count: number): Group[] {
  if (!isRecord(value) || !Array.isArray(value.lines)) {
    throw new Error("grouping has no lines list");
  }
  const groups: Group[] = [];
  let first = 0;
  for (const line of value.lines) {
    if (!isRecord(line)) throw new Error("grouping line is not an object");
    const { last, speaker } = line;
    if (typeof last !== "number" || !Number.isInteger(last)) {
      throw new Error("grouping line has no integer last");
    }
    if (last < first || last >= count) {
      throw new Error(
        `grouping line ends at ${last}, expected ${first}..${count - 1}`,
      );
    }
    const known = SPEAKERS.find((s) => s === speaker);
    if (known === undefined)
      throw new Error("grouping line has an unknown speaker");
    groups.push({ first, last, speaker: known });
    first = last + 1;
  }
  if (first !== count) {
    throw new Error(`grouping covers ${first} of ${count} pieces`);
  }
  return groups;
}

/** One LLM call in JSON mode for one batch. Throws on any failure; the Workflow step retries it. */
export async function groupPieces(
  run: RunModel,
  model: string,
  pieces: Piece[],
): Promise<Group[]> {
  const output = await run(model, {
    messages: buildGroupingMessages(pieces),
    response_format: { type: "json_schema", json_schema: GROUPING_SCHEMA },
    max_tokens: 2048,
    temperature: 0,
  });
  if (!isRecord(output)) throw new Error("grouping output is not an object");
  const response = output.response;
  return interpretGrouping(
    typeof response === "string" ? JSON.parse(response) : response,
    pieces.length,
  );
}
