import { DurableObject } from "cloudflare:workers";

/** Most stops returned by the Stops screen. */
export const STOPS_LIMIT = 50;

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
