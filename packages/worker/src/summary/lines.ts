import type { SummaryLine } from "@rearview/shared";
import { joinWords } from "../speech/words";
import { type Group, type LogRow, NOT_TRANSCRIBED, type Piece } from "./types";

/** Conversation lines from grouped pieces, plus one line per untranscribed window, by time. */
export function linesOf(
  batches: { pieces: Piece[]; groups: Group[] }[],
  rows: LogRow[],
): SummaryLine[] {
  const lines: SummaryLine[] = [];
  for (const { pieces, groups } of batches) {
    for (const group of groups) {
      const words = pieces
        .slice(group.first, group.last + 1)
        .flatMap((piece) => piece.words);
      const first = words[0];
      const last = words[words.length - 1];
      if (first === undefined || last === undefined) continue;
      lines.push({
        startMs: first.startMs,
        endMs: last.endMs,
        speaker: group.speaker,
        text: joinWords(words),
      });
    }
  }
  return byTime([...lines, ...untranscribedLines(rows)]);
}

/** One line per window that was never transcribed, so a lawyer knows to listen. */
export function untranscribedLines(rows: LogRow[]): SummaryLine[] {
  return rows
    .filter((row) => row.text === null)
    .map((row) => ({
      startMs: row.tStartMs,
      endMs: row.tEndMs,
      speaker: "unattributed",
      text: NOT_TRANSCRIBED,
    }));
}

export function byTime(lines: SummaryLine[]): SummaryLine[] {
  return [...lines].sort((a, b) => a.startMs - b.startMs);
}
