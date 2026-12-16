import { DurableObject } from "cloudflare:workers";

/** Most stops returned by the Stops screen. */
export const STOPS_LIMIT = 50;

/**
 * Voice signature checks per user per UTC day. Each one calls speech-to-text, which spends the
 * shared Workers AI quota that live coaching needs.
 */
export const SIGNATURE_CHECKS_PER_DAY = 5;

/**
 * One per user ID: which encounters the user owns. Status and summary state live only in each
 * EncounterSession, so the two never disagree; this list is only the index.
 */
export class UserAccount extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS stops (
        encounter_id TEXT PRIMARY KEY,
        added_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS signature_checks (
        day TEXT PRIMARY KEY,
        count INTEGER NOT NULL
      );
    `);
  }

  /** Safe to repeat: the client re-POSTs on every reconnect. */
  addStop(encounterId: string, nowMs: number = Date.now()): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO stops (encounter_id, added_at) VALUES (?, ?) ON CONFLICT (encounter_id) DO NOTHING",
      encounterId,
      nowMs,
    );
  }

  removeStop(encounterId: string): void {
    this.ctx.storage.sql.exec(
      "DELETE FROM stops WHERE encounter_id = ?",
      encounterId,
    );
  }

  /** Counts one voice signature check for today; false when today's checks are used up. */
  takeSignatureCheck(nowMs: number = Date.now()): boolean {
    const day = new Date(nowMs).toISOString().slice(0, 10);
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM signature_checks WHERE day <> ?", day);
    const used =
      sql
        .exec<{ count: number }>(
          "SELECT count FROM signature_checks WHERE day = ?",
          day,
        )
        .toArray()[0]?.count ?? 0;
    if (used >= SIGNATURE_CHECKS_PER_DAY) return false;
    sql.exec(
      "INSERT INTO signature_checks (day, count) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET count = count + 1",
      day,
    );
    return true;
  }

  /** Undoes one of today's checks (its speech-to-text call failed). */
  giveBackSignatureCheck(nowMs: number = Date.now()): void {
    this.ctx.storage.sql.exec(
      "UPDATE signature_checks SET count = count - 1 WHERE day = ? AND count > 0",
      new Date(nowMs).toISOString().slice(0, 10),
    );
  }

  /** Every stop, for account deletion (no limit). */
  allStopIds(): string[] {
    return this.ctx.storage.sql
      .exec<{ encounter_id: string }>("SELECT encounter_id FROM stops")
      .toArray()
      .map((row) => row.encounter_id);
  }

  /** Newest first. */
  stopIds(): string[] {
    return this.ctx.storage.sql
      .exec<{ encounter_id: string }>(
        "SELECT encounter_id FROM stops ORDER BY added_at DESC, encounter_id LIMIT ?",
        STOPS_LIMIT,
      )
      .toArray()
      .map((row) => row.encounter_id);
  }
}
