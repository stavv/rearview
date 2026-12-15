import type { EncounterLog } from "../summary/types";
import { readCoachingLines } from "./coaching-lines";
import { type EncounterRow, toStatus } from "./encounter-row";
import { readRows, readWords } from "./windows";

/** What the summary Workflow reads. */
export function readLog(
  sql: SqlStorage,
  encounter: EncounterRow,
): EncounterLog {
  return {
    status: toStatus(encounter.status),
    rows: readRows(sql),
    words: readWords(sql),
    coaching: readCoachingLines(sql),
  };
}
