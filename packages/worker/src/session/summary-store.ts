import type { EncounterSummary } from "@rearview/shared";

/** Stores a summary unless a newer revision is already stored. Safe to repeat. */
export function saveSummary(sql: SqlStorage, summary: EncounterSummary): void {
  sql.exec(
    `INSERT INTO summary (id, revision, json) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, json = excluded.json
     WHERE excluded.revision >= summary.revision`,
    summary.revision,
    JSON.stringify(summary),
  );
}

/** The newest stored summary, or null while none is ready. */
export function readSummary(sql: SqlStorage): EncounterSummary | null {
  const row = sql
    .exec<{ json: string }>("SELECT json FROM summary")
    .toArray()[0];
  // Written only by saveSummary from a typed EncounterSummary.
  return row === undefined ? null : (JSON.parse(row.json) as EncounterSummary);
}
