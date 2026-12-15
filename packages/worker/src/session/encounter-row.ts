import type { EncounterStatus } from "@rearview/shared";

/** The single row of the `encounter` table. Column names match the SQL. */
export interface EncounterRow extends Record<string, string | number | null> {
  encounter_id: string;
  owner: string;
  started_at: string;
  status: string;
  /** Creation, or the last window received (resends included). */
  last_activity_at: number;
  /** 1 when windows arrived after the last requested summary. */
  needs_summary: number;
  /** Newest summary revision requested. */
  summary_revision: number;
  /** Newest revision whose Workflow instance is known to exist. */
  started_revision: number;
}

const STATUSES: readonly EncounterStatus[] = ["open", "closed", "interrupted"];

export function toStatus(value: string): EncounterStatus {
  const status = STATUSES.find((s) => s === value);
  if (status === undefined)
    throw new Error(`Unknown encounter status "${value}"`);
  return status;
}

/** The encounter, or null before open() created it (or after it was deleted). */
export function readEncounter(sql: SqlStorage): EncounterRow | null {
  // exec<T> only names the row shape; the SELECT returns exactly these columns.
  return sql.exec<EncounterRow>("SELECT * FROM encounter").toArray()[0] ?? null;
}

export function insertEncounter(
  sql: SqlStorage,
  encounterId: string,
  owner: string,
  nowMs: number,
): void {
  sql.exec(
    `INSERT INTO encounter (id, encounter_id, owner, started_at, status, last_activity_at)
     VALUES (1, ?, ?, ?, 'open', ?)`,
    encounterId,
    owner,
    new Date(nowMs).toISOString(),
    nowMs,
  );
}

export function setStatus(sql: SqlStorage, status: EncounterStatus): void {
  sql.exec("UPDATE encounter SET status = ?", status);
}

/** A window arrived: the client is alive, and the summary needs a new run. */
export function recordActivity(sql: SqlStorage, nowMs: number): void {
  sql.exec("UPDATE encounter SET last_activity_at = ?", nowMs);
}

export function markNeedsSummary(sql: SqlStorage): void {
  sql.exec("UPDATE encounter SET needs_summary = 1");
}
