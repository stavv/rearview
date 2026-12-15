import type { AudioWindowHeader, Speaker } from "@rearview/shared";
import { joinWords, lastSentence, type TimedWord } from "../speech/words";
import type { LogRow } from "../summary/types";

export function hasWindow(sql: SqlStorage, seq: number): boolean {
  return (
    sql.exec("SELECT 1 FROM windows WHERE seq = ?", seq).toArray().length > 0
  );
}

/** Logs a stored window. False when a row for this seq already exists (the first row wins). */
export function insertWindow(
  sql: SqlStorage,
  header: AudioWindowHeader,
  r2Key: string,
  sha256: string,
  nowMs: number,
): boolean {
  return (
    sql.exec(
      `INSERT INTO windows (seq, t_start_ms, t_end_ms, r2_key, sha256, received_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (seq) DO NOTHING`,
      header.seq,
      header.tStartMs,
      header.tEndMs,
      r2Key,
      sha256,
      nowMs,
    ).rowsWritten > 0
  );
}

/** Stores the window's text and its words (replacing any from an earlier run). */
export function saveTranscript(
  sql: SqlStorage,
  seq: number,
  words: TimedWord[],
  overlapMs: number,
): void {
  sql.exec(
    "UPDATE windows SET text = ?, overlap_ms = ? WHERE seq = ?",
    joinWords(words),
    overlapMs,
    seq,
  );
  sql.exec("DELETE FROM words WHERE seq = ?", seq);
  for (const [idx, word] of words.entries()) {
    sql.exec(
      "INSERT INTO words (seq, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?)",
      seq,
      idx,
      Math.round(word.startMs),
      Math.round(word.endMs),
      word.text,
    );
  }
}

/** Context for the next STT call: the last sentence of the window before `seq`, if any. */
export function previousText(sql: SqlStorage, seq: number): string | null {
  const row = sql
    .exec<{ text: string | null }>(
      "SELECT text FROM windows WHERE seq = ?",
      seq - 1,
    )
    .toArray()[0];
  const text = row?.text ?? null;
  return text === null || text === "" ? null : lastSentence(text);
}

/**
 * Labels the windows a turn overlaps. A window two turns label differently becomes
 * unattributed: we never guess who spoke.
 */
export function labelSpeaker(
  sql: SqlStorage,
  speaker: Speaker,
  fromMs: number,
  toMs: number,
): void {
  sql.exec(
    `UPDATE windows
     SET speaker = CASE WHEN speaker_set = 0 OR speaker = ? THEN ? ELSE 'unattributed' END,
         speaker_set = 1
     WHERE t_start_ms < ? AND t_end_ms > ?`,
    speaker,
    speaker,
    toMs,
    fromMs,
  );
}

export function readRows(sql: SqlStorage): LogRow[] {
  return sql
    .exec<{
      seq: number;
      t_start_ms: number;
      t_end_ms: number;
      text: string | null;
    }>("SELECT seq, t_start_ms, t_end_ms, text FROM windows ORDER BY seq")
    .toArray()
    .map((row) => ({
      seq: row.seq,
      tStartMs: row.t_start_ms,
      tEndMs: row.t_end_ms,
      text: row.text,
    }));
}

/** Every transcribed word, in time order. */
export function readWords(sql: SqlStorage): TimedWord[] {
  return sql
    .exec<{ start_ms: number; end_ms: number; text: string }>(
      "SELECT start_ms, end_ms, text FROM words ORDER BY start_ms, seq, idx",
    )
    .toArray()
    .map((row) => ({
      startMs: row.start_ms,
      endMs: row.end_ms,
      text: row.text,
    }));
}
