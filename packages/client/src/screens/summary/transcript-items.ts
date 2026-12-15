import type { CoachingLine, SummaryLine } from "@rearview/shared";

export type TranscriptItem =
  | { kind: "spoken"; index: number; line: SummaryLine }
  | { kind: "coach"; line: CoachingLine };

/** Spoken lines and coaching lines in one list, by time; a spoken line comes first on a tie. */
export function transcriptItems(
  timeline: SummaryLine[],
  coaching: CoachingLine[],
): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  let c = 0;
  for (const [index, line] of timeline.entries()) {
    for (; c < coaching.length; c++) {
      const coach = coaching[c];
      if (coach === undefined || coach.tMs >= line.startMs) break;
      items.push({ kind: "coach", line: coach });
    }
    items.push({ kind: "spoken", index, line });
  }
  for (const coach of coaching.slice(c))
    items.push({ kind: "coach", line: coach });
  return items;
}
