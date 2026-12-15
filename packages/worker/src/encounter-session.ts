import { DurableObject } from "cloudflare:workers";
import {
  type AudioWindowHeader,
  type CoachingLine,
  type CorpusLevel,
  type DegradedReason,
  decodeAudioFrame,
  type EncounterStatus,
  type EncounterSummary,
  parseClientTextMessage,
  type ServerMessage,
  type StopListItem,
  TICKET_PARAM,
} from "@rearview/shared";
import {
  type Coach,
  classifyAiError,
  type PastTurn,
  type RunModel,
  workersAiCoach,
} from "./coach";
import { audioKey, interruptTimeoutMs, summaryInstanceId } from "./config";
import type { LogRow } from "./conversation";
import { loadCorpus } from "./corpora";
import { type Corpus, retrieve } from "./corpus";
import { type SpeechToText, workersAiSpeechToText } from "./stt";
import {
  advanceTurns,
  joinWords,
  lastSentence,
  type TimedWord,
  wordsInWindow,
} from "./transcript";
import {
  concat,
  durationMs,
  encodeWav,
  type Pcm16,
  parseWav,
  tail,
} from "./wav";

/** How long a WebSocket ticket stays valid. */
export const TICKET_TTL_MS = 30_000;

/** Delay before retrying a Workflow create() that failed. */
export const SUMMARY_RETRY_MS = 10_000;

/** Audio of the previous window prepended for STT only (never stored). */
export const STT_OVERLAP_MS = 500;

/** A turn that ended longer ago than this (in encounter time) gets no coaching: the moment passed. */
export const COACH_MAX_AGE_MS = 20_000;

/** Earlier turns sent to the LLM as context. */
export const RECENT_TURNS = 6;

/** Close code sent to a socket replaced by a newer connection of the same encounter. */
export const CLOSE_REPLACED = 4000;

/** Close code when a window couldn't be stored: the client reconnects and resends it. */
export const CLOSE_STORAGE_FAILED = 1011;

/** What the summary Workflow reads. */
export interface EncounterLog {
  status: EncounterStatus;
  rows: LogRow[];
  /** Every transcribed word, in time order. */
  words: TimedWord[];
  coaching: CoachingLine[];
}

const LEVELS: readonly CorpusLevel[] = ["federal", "state", "city"];

export type OpenResult =
  | { ok: true; ticket: string; created: boolean }
  | { ok: false; reason: "not_owner" };

/** The single row of the `encounter` table. Column names match the SQL. */
interface EncounterRow extends Record<string, string | number | null> {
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

function toStatus(value: string): EncounterStatus {
  const status = STATUSES.find((s) => s === value);
  if (status === undefined)
    throw new Error(`Unknown encounter status "${value}"`);
  return status;
}

/** One per encounter: live WebSocket, incident log, audio intake. */
export class EncounterSession extends DurableObject<Env> {
  /** Public so tests can swap in a fake; Workers AI otherwise. */
  speechToText: SpeechToText;

  /** Public so tests can swap in a fake; Workers AI otherwise. */
  coach: Coach;

  /** Public so tests can swap in their own; the bundled jurisdiction otherwise. */
  corpus: Corpus;

  /** STT runs one window at a time, in arrival order, so each sees the previous one's result. */
  private transcription: Promise<void> = Promise.resolve();

  /** LLM calls run one turn at a time, apart from STT, so a slow call never delays transcription. */
  private coaching: Promise<void> = Promise.resolve();

  /** Words of the turn still going; in memory only, like the context below. */
  private pendingTurn: TimedWord[] = [];
  private recentTurns: PastTurn[] = [];

  /** The previous window's last samples, kept in memory only; lost on eviction (then no overlap). */
  private previousTail: { seq: number; pcm: Pcm16 } | null = null;

  /** Each failure is announced once per DO lifetime; the client speaks one safe line for it. */
  private readonly degradedSent = new Set<DegradedReason>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const run: RunModel = (model, inputs) => env.AI.run(model, inputs);
    this.speechToText = workersAiSpeechToText(run, env.STT_MODEL);
    this.coach = workersAiCoach(run, env.LLM_MODEL);
    this.corpus = loadCorpus();
    ctx.storage.sql.exec(`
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

  /**
   * Creates the encounter on first call, then issues a single-use WebSocket ticket.
   * Called on Start and again on every reconnect. Another user's encounter is refused.
   */
  async open(
    encounterId: string,
    owner: string,
    nowMs: number = Date.now(),
  ): Promise<OpenResult> {
    const sql = this.ctx.storage.sql;
    const existing = this.encounterRow();
    if (existing !== null && existing.encounter_id !== encounterId) {
      throw new Error(
        `Durable Object holds ${existing.encounter_id}, not ${encounterId}`,
      );
    }
    if (existing !== null && existing.owner !== owner) {
      return { ok: false, reason: "not_owner" };
    }
    if (existing === null) {
      sql.exec(
        `INSERT INTO encounter (id, encounter_id, owner, started_at, status, last_activity_at)
         VALUES (1, ?, ?, ?, 'open', ?)`,
        encounterId,
        owner,
        new Date(nowMs).toISOString(),
        nowMs,
      );
      // Even a client that dies before its first window gets its encounter closed.
      await this.ctx.storage.setAlarm(nowMs + interruptTimeoutMs(this.env));
    }
    sql.exec("DELETE FROM tickets WHERE expires_at <= ?", nowMs);
    const ticket = newTicket();
    sql.exec(
      "INSERT INTO tickets (ticket, expires_at) VALUES (?, ?)",
      ticket,
      nowMs + TICKET_TTL_MS,
    );
    return { ok: true, ticket, created: existing === null };
  }

  /** WebSocket upgrade, already routed here by the Worker. The ticket is burned on first use. */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const ticket = new URL(request.url).searchParams.get(TICKET_PARAM);
    if (ticket === null || !this.consumeTicket(ticket, Date.now())) {
      return new Response("Invalid or expired ticket", { status: 401 });
    }
    // One live connection per encounter: a reconnect replaces the old socket.
    for (const old of this.ctx.getWebSockets()) {
      old.close(CLOSE_REPLACED, "Replaced by a newer connection");
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message === "string") {
      const parsed = parseClientTextMessage(message);
      if (!parsed.ok) {
        console.error(`Dropped invalid text message: ${parsed.error}`);
        return;
      }
      if (parsed.value.type === "end") await this.end(ws);
      return;
    }
    const frame = decodeAudioFrame(message);
    if (!frame.ok) {
      // A resend would carry the same bytes, so closing would only loop; drop and log.
      console.error(`Dropped invalid audio frame: ${frame.error}`);
      return;
    }
    await this.receiveWindow(ws, frame.value.header, frame.value.wav);
  }

  /** Flow 2: store the window (R2 first, then the log row), then ack. A resend is only acked. */
  private async receiveWindow(
    ws: WebSocket,
    header: AudioWindowHeader,
    wav: Uint8Array,
  ): Promise<void> {
    const encounter = this.requireEncounter();
    const nowMs = Date.now();
    await this.ctx.storage.setAlarm(nowMs + interruptTimeoutMs(this.env));
    this.ctx.storage.sql.exec(
      "UPDATE encounter SET last_activity_at = ?",
      nowMs,
    );

    if (!this.hasWindow(header.seq)) {
      const key = audioKey(encounter.encounter_id, header.seq);
      const sha256 = await sha256Hex(wav);
      try {
        // R2 checks the bytes against the hash we computed.
        await this.env.AUDIO.put(key, wav, {
          sha256,
          httpMetadata: { contentType: "audio/wav" },
        });
      } catch (error) {
        console.error(`Storing window ${header.seq} failed`, error);
        ws.close(CLOSE_STORAGE_FAILED, "Storage failed");
        return;
      }
      // Two resends of one seq can both reach this point; the first row wins.
      const inserted = this.ctx.storage.sql.exec(
        `INSERT INTO windows (seq, t_start_ms, t_end_ms, r2_key, sha256, received_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (seq) DO NOTHING`,
        header.seq,
        header.tStartMs,
        header.tEndMs,
        key,
        sha256,
        nowMs,
      ).rowsWritten;
      this.ctx.storage.sql.exec("UPDATE encounter SET needs_summary = 1");
      if (inserted > 0) {
        this.transcription = this.transcription.then(async () => {
          const words = await this.transcribe(header, wav);
          if (words !== null) this.followTurns(header, words);
        });
      }
    }
    send(ws, { type: "ack", seq: header.seq });
  }

  /**
   * The log for summary `revision`, after pending STT has finished; null when a newer revision
   * was requested since (that run covers this one).
   */
  async getLog(revision: number): Promise<EncounterLog | null> {
    await this.settled();
    const encounter = this.requireEncounter();
    if (revision < encounter.summary_revision) return null;
    const sql = this.ctx.storage.sql;
    const rows = sql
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
    const words = sql
      .exec<{ start_ms: number; end_ms: number; text: string }>(
        "SELECT start_ms, end_ms, text FROM words ORDER BY start_ms, seq, idx",
      )
      .toArray()
      .map((row) => ({
        startMs: row.start_ms,
        endMs: row.end_ms,
        text: row.text,
      }));
    return {
      status: toStatus(encounter.status),
      rows,
      words,
      coaching: this.coachingLines(),
    };
  }

  private coachingLines(): CoachingLine[] {
    return this.ctx.storage.sql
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

  /** Stores a summary unless a newer revision is already stored. Safe to repeat. */
  async saveSummary(summary: EncounterSummary): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO summary (id, revision, json) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, json = excluded.json
       WHERE excluded.revision >= summary.revision`,
      summary.revision,
      JSON.stringify(summary),
    );
  }

  /** True when `uid` owns this encounter. False for an encounter that doesn't exist. */
  ownedBy(uid: string): boolean {
    return this.encounterRow()?.owner === uid;
  }

  /** The Stops screen row, for the owner only. */
  stopFor(uid: string): StopListItem | null {
    const encounter = this.encounterRow();
    if (encounter === null || encounter.owner !== uid) return null;
    return {
      encounterId: encounter.encounter_id,
      startedAt: encounter.started_at,
      status: toStatus(encounter.status),
      summaryReady: this.getSummary() !== null,
    };
  }

  /** The newest summary, for the owner only; null when not theirs or not ready. */
  summaryFor(uid: string): EncounterSummary | null {
    return this.ownedBy(uid) ? this.getSummary() : null;
  }

  /** The newest stored summary, or null while none is ready. */
  getSummary(): EncounterSummary | null {
    const row = this.ctx.storage.sql
      .exec<{ json: string }>("SELECT json FROM summary")
      .toArray()[0];
    // Written only by saveSummary from a typed EncounterSummary.
    return row === undefined
      ? null
      : (JSON.parse(row.json) as EncounterSummary);
  }

  /** Resolves once every window received so far has been through STT and coaching. */
  async settled(): Promise<void> {
    await this.transcription;
    await this.coaching;
  }

  /**
   * Flow 2, after the ack: STT with a short overlap from the previous window, keep only this
   * window's words, store the text. Never throws: a failure leaves the text null, is announced,
   * and returns null (unknown speech, so turns are left as they are).
   */
  private async transcribe(
    header: AudioWindowHeader,
    wav: Uint8Array,
  ): Promise<TimedWord[] | null> {
    const pcm = parseWav(wav);
    if (!pcm.ok) {
      console.error(`Window ${header.seq} is not usable audio: ${pcm.error}`);
      this.announce("stt_failed");
      return null;
    }
    const previous =
      this.previousTail?.seq === header.seq - 1 ? this.previousTail.pcm : null;
    const overlap =
      previous === null
        ? { data: new Uint8Array(0) }
        : tail(previous, STT_OVERLAP_MS);
    const overlapMs = durationMs(overlap);
    this.previousTail = { seq: header.seq, pcm: pcm.value };
    try {
      const words = await this.speechToText({
        wav: encodeWav(concat(overlap, pcm.value)),
        initialPrompt: this.previousText(header.seq),
      });
      const kept = wordsInWindow(words, overlapMs, header);
      const sql = this.ctx.storage.sql;
      sql.exec(
        "UPDATE windows SET text = ?, overlap_ms = ? WHERE seq = ?",
        joinWords(kept),
        overlapMs,
        header.seq,
      );
      sql.exec("DELETE FROM words WHERE seq = ?", header.seq);
      for (const [idx, word] of kept.entries()) {
        sql.exec(
          "INSERT INTO words (seq, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?)",
          header.seq,
          idx,
          Math.round(word.startMs),
          Math.round(word.endMs),
          word.text,
        );
      }
      return kept;
    } catch (error) {
      console.error(`STT failed for window ${header.seq}`, error);
      this.announce("stt_failed");
      return null;
    }
  }

  /** Flow 3: a pause of ~1 s ends a turn; each ended turn goes to the LLM once. */
  private followTurns(header: AudioWindowHeader, words: TimedWord[]): void {
    const progress = advanceTurns(this.pendingTurn, words, header.tEndMs);
    this.pendingTurn = progress.pending;
    for (const turn of progress.completed) {
      this.coaching = this.coaching.then(() => this.coachTurn(turn));
    }
  }

  /** Labels the turn's windows and speaks a coaching line if the LLM gives one. Never throws. */
  private async coachTurn(turn: TimedWord[]): Promise<void> {
    const encounter = this.requireEncounter();
    const first = turn[0];
    const last = turn[turn.length - 1];
    if (first === undefined || last === undefined) return;
    if (toStatus(encounter.status) !== "open") return;
    // Encounter time now, from the server's start time; resent old audio is too late to coach on.
    const elapsedMs = Date.now() - Date.parse(encounter.started_at);
    if (elapsedMs - last.endMs > COACH_MAX_AGE_MS) return;

    const text = joinWords(turn);
    const sections = retrieve(this.corpus, text);
    let decision: Awaited<ReturnType<Coach>>;
    try {
      decision = await this.coach({
        recentTurns: this.recentTurns,
        turnText: text,
        sections,
      });
    } catch (error) {
      const failure = classifyAiError(error);
      console.error(`Coaching failed (${failure.reason})`, failure.message);
      this.announce(failure.reason);
      return;
    }
    this.ctx.storage.sql.exec(
      `UPDATE windows
       SET speaker = CASE WHEN speaker_set = 0 OR speaker = ? THEN ? ELSE 'unattributed' END,
           speaker_set = 1
       WHERE t_start_ms < ? AND t_end_ms > ?`,
      decision.speaker,
      decision.speaker,
      last.endMs,
      first.startMs,
    );
    this.recentTurns = [
      ...this.recentTurns,
      { speaker: decision.speaker, text },
    ].slice(-RECENT_TURNS);
    if (decision.line !== null) {
      const { text: lineText, citation } = decision.line;
      this.ctx.storage.sql.exec(
        "INSERT INTO coaching (t_ms, text, section_id, level, source) VALUES (?, ?, ?, ?, ?)",
        last.endMs,
        lineText,
        citation?.sectionId ?? null,
        citation?.level ?? null,
        citation?.source ?? null,
      );
      for (const ws of this.ctx.getWebSockets()) send(ws, decision.line);
    }
  }

  private previousText(seq: number): string | null {
    const row = this.ctx.storage.sql
      .exec<{ text: string | null }>(
        "SELECT text FROM windows WHERE seq = ?",
        seq - 1,
      )
      .toArray()[0];
    const text = row?.text ?? null;
    return text === null || text === "" ? null : lastSentence(text);
  }

  /** Sends `degraded` to the live socket, once per reason. */
  private announce(reason: DegradedReason): void {
    if (this.degradedSent.has(reason)) return;
    this.degradedSent.add(reason);
    for (const ws of this.ctx.getWebSockets())
      send(ws, { type: "degraded", reason });
  }

  /** Flow 5: the user confirmed Stop. */
  private async end(ws: WebSocket): Promise<void> {
    const encounter = this.requireEncounter();
    this.ctx.storage.sql.exec("UPDATE encounter SET status = 'closed'");
    if (encounter.needs_summary === 1 || encounter.summary_revision === 0) {
      await this.requestSummary();
    }
    send(ws, { type: "ended", status: "closed" });
  }

  /**
   * Fires 2 minutes (config) after the last window, or later to retry a summary start.
   * Open and silent → interrupted, summarized. Closed or interrupted with late windows → re-summarized.
   */
  override async alarm(): Promise<void> {
    const encounter = this.encounterRow();
    if (encounter === null) return;
    const nowMs = Date.now();
    if (encounter.started_revision < encounter.summary_revision) {
      await this.startWorkflow(
        encounter.encounter_id,
        encounter.summary_revision,
      );
    }
    const status = toStatus(encounter.status);
    if (status === "open") {
      const due = encounter.last_activity_at + interruptTimeoutMs(this.env);
      if (nowMs < due) {
        await this.ctx.storage.setAlarm(due);
        return;
      }
      this.ctx.storage.sql.exec("UPDATE encounter SET status = 'interrupted'");
      await this.requestSummary();
      return;
    }
    if (encounter.needs_summary === 1) await this.requestSummary();
  }

  /** Stores the next revision before create(), so a retry with the same ID is harmless. */
  private async requestSummary(): Promise<void> {
    const row = this.ctx.storage.sql
      .exec<{ encounter_id: string; summary_revision: number }>(
        `UPDATE encounter SET summary_revision = summary_revision + 1, needs_summary = 0
         RETURNING encounter_id, summary_revision`,
      )
      .one();
    await this.startWorkflow(row.encounter_id, row.summary_revision);
  }

  private async startWorkflow(
    encounterId: string,
    revision: number,
  ): Promise<void> {
    try {
      await this.env.ENCOUNTER_SUMMARY.create({
        id: summaryInstanceId(encounterId, revision),
        params: { encounterId, revision },
      });
    } catch (error) {
      if (!isAlreadyExists(error)) {
        console.error(
          `Starting summary revision ${revision} failed; retrying`,
          error,
        );
        await this.retrySoon();
        return;
      }
    }
    this.ctx.storage.sql.exec(
      "UPDATE encounter SET started_revision = max(started_revision, ?)",
      revision,
    );
  }

  private async retrySoon(): Promise<void> {
    const retryAt = Date.now() + SUMMARY_RETRY_MS;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > retryAt)
      await this.ctx.storage.setAlarm(retryAt);
  }

  private encounterRow(): EncounterRow | null {
    // exec<T> only names the row shape; the SELECT returns exactly these columns.
    return (
      this.ctx.storage.sql
        .exec<EncounterRow>("SELECT * FROM encounter")
        .toArray()[0] ?? null
    );
  }

  private requireEncounter(): EncounterRow {
    const row = this.encounterRow();
    // A socket exists only after open() created the row.
    if (row === null) throw new Error("Encounter does not exist");
    return row;
  }

  private hasWindow(seq: number): boolean {
    return (
      this.ctx.storage.sql
        .exec("SELECT 1 FROM windows WHERE seq = ?", seq)
        .toArray().length > 0
    );
  }

  private consumeTicket(ticket: string, nowMs: number): boolean {
    const row = this.ctx.storage.sql
      .exec<{ expires_at: number }>(
        "DELETE FROM tickets WHERE ticket = ? RETURNING expires_at",
        ticket,
      )
      .toArray()[0];
    return row !== undefined && row.expires_at > nowMs;
  }
}

function send(ws: WebSocket, message: ServerMessage): void {
  ws.send(JSON.stringify(message));
}

/** Workflows reject a reused instance ID with `instance.already_exists`. */
function isAlreadyExists(error: unknown): boolean {
  return error instanceof Error && error.message.includes("already_exists");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function newTicket(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
