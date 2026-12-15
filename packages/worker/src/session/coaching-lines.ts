import type { CoachingLine, CoachMessage, CorpusLevel } from "@rearview/shared";

const LEVELS: readonly CorpusLevel[] = ["federal", "state", "city"];

/** Keeps a line spoken into the earbud, for the summary. */
export function saveCoachingLine(
  sql: SqlStorage,
  tMs: number,
  line: CoachMessage,
): void {
  sql.exec(
    "INSERT INTO coaching (t_ms, text, section_id, level, source) VALUES (?, ?, ?, ?, ?)",
    tMs,
    line.text,
    line.citation?.sectionId ?? null,
    line.citation?.level ?? null,
    line.citation?.source ?? null,
  );
}

export function readCoachingLines(sql: SqlStorage): CoachingLine[] {
  return sql
    .exec<{
      t_ms: number;
      text: string;
      section_id: string | null;
      level: string | null;
      source: string | null;
    }>(
      "SELECT t_ms, text, section_id, level, source FROM coaching ORDER BY t_ms, id",
    )
    .toArray()
    .map((row) => {
      const level = LEVELS.find((l) => l === row.level);
      const citation =
        row.section_id === null || row.source === null || level === undefined
          ? null
          : { sectionId: row.section_id, level, source: row.source };
      return { tMs: row.t_ms, text: row.text, citation };
    });
}
