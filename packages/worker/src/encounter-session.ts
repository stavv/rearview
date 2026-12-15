import { DurableObject } from "cloudflare:workers";
import {
  type AudioWindowHeader,
  decodeAudioFrame,
  type EncounterStatus,
  parseClientTextMessage,
  type ServerMessage,
  TICKET_PARAM,
} from "@rearview/shared";
import { audioKey, interruptTimeoutMs, summaryInstanceId } from "./config";

/** How long a WebSocket ticket stays valid. */
export const TICKET_TTL_MS = 30_000;

/** Delay before retrying a Workflow create() that failed. */
export const SUMMARY_RETRY_MS = 10_000;

/** Close code sent to a socket replaced by a newer connection of the same encounter. */
export const CLOSE_REPLACED = 4000;

/** Close code when a window couldn't be stored: the client reconnects and resends it. */
export const CLOSE_STORAGE_FAILED = 1011;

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
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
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
        speaker TEXT NOT NULL DEFAULT 'unattributed'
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
      this.ctx.storage.sql.exec(
        `INSERT INTO windows (seq, t_start_ms, t_end_ms, r2_key, sha256, received_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (seq) DO NOTHING`,
        header.seq,
        header.tStartMs,
        header.tEndMs,
        key,
        sha256,
        nowMs,
      );
      this.ctx.storage.sql.exec("UPDATE encounter SET needs_summary = 1");
    }
    send(ws, { type: "ack", seq: header.seq });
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
