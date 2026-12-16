import type { Speaker } from "@rearview/shared";
import { clock } from "../lib/clock";
import { joinWords } from "../speech/words";
import { startOf } from "./pieces";
import type { Piece } from "./types";

export const SPEAKERS: readonly Speaker[] = ["officer", "user", "unattributed"];

export const GROUPING_SCHEMA = {
  type: "object",
  properties: {
    lines: {
      type: "array",
      // Without it Llama 3.3 answers {"lines":[]}. A stop with audio always has a line.
      minItems: 1,
      items: {
        type: "object",
        properties: {
          last: { type: "integer" },
          speaker: { type: "string", enum: SPEAKERS },
        },
        required: ["last", "speaker"],
      },
    },
  },
  required: ["lines"],
} as const;

export const GROUPING_PROMPT = `You read part of a police traffic stop transcript. It is cut into numbered pieces at short pauses, so one sentence can span several pieces.
Group neighbouring pieces into lines. A line is what one person said in one go: one sentence or a few. Start a new line when the speaker changes.
For each line, in order, give the number of its last piece and who spoke: "officer", "user" (the driver) or "unattributed".
Use "unattributed" unless the words make the speaker clear. Never guess.
Every piece belongs to exactly one line. The last line ends at the last piece.
Answer in JSON.`;

export function buildGroupingMessages(
  pieces: Piece[],
): { role: "system" | "user"; content: string }[] {
  const numbered = pieces
    .map(
      (piece, i) =>
        `[${i}] (${clock(startOf(piece))}) ${joinWords(piece.words)}`,
    )
    .join("\n");
  return [
    { role: "system", content: GROUPING_PROMPT },
    { role: "user", content: `PIECES:\n${numbered}` },
  ];
}
