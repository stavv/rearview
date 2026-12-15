/** Creates the session's tables. Safe to run again, for example right after deleteAll(). */
export function createSchema(sql: SqlStorage): void {
  sql.exec(`
      -- Set when the owner deleted the stop: the ID is never used again.
      CREATE TABLE IF NOT EXISTS deleted (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        owner TEXT NOT NULL,
        deleted_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS encounter (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        encounter_id TEXT NOT NULL,
        owner TEXT NOT NULL,
        started_at TEXT NOT NULL,
        status TEXT NOT NULL,
        last_activity_at INTEGER NOT NULL,
        needs_summary INTEGER NOT NULL DEFAULT 0,
        summary_revision INTEGER NOT NULL DEFAULT 0,
        started_revision INTEGER NOT NULL DEFAULT 0
      );
      -- The newest summary only; an older revision never overwrites a newer one.
      -- Lines spoken into the earbud, kept for the summary.
      CREATE TABLE IF NOT EXISTS coaching (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        t_ms INTEGER NOT NULL,
        text TEXT NOT NULL,
        section_id TEXT,
        level TEXT,
        source TEXT
      );
      CREATE TABLE IF NOT EXISTS summary (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tickets (
        ticket TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS windows (
        seq INTEGER PRIMARY KEY,
        t_start_ms INTEGER NOT NULL,
        t_end_ms INTEGER NOT NULL,
        r2_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        overlap_ms INTEGER,
        text TEXT,
        speaker TEXT NOT NULL DEFAULT 'unattributed',
        -- 1 once a turn labeled this window; a second, different label makes it unattributed.
        speaker_set INTEGER NOT NULL DEFAULT 0
      );
      -- Each transcribed word with its time from encounter start, so the summary can group
      -- words into real sentences across window edges.
      CREATE TABLE IF NOT EXISTS words (
        seq INTEGER NOT NULL,
        idx INTEGER NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (seq, idx)
      );
    `);
}
