import { DurableObject } from "cloudflare:workers";
import { TICKET_PARAM } from "@rearview/shared";

/** How long a WebSocket ticket stays valid. */
export const TICKET_TTL_MS = 30_000;

/** Close code sent to a socket replaced by a newer connection of the same encounter. */
export const CLOSE_REPLACED = 4000;

export type OpenResult =
  | { ok: true; ticket: string; created: boolean }
  | { ok: false; reason: "not_owner" };

/** One per encounter: live WebSocket, incident log, audio intake. */
export class EncounterSession extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Single row: the encounter's identity, owner and lifecycle.
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS encounter (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        encounter_id TEXT NOT NULL,
        owner TEXT NOT NULL,
        started_at TEXT NOT NULL,
        status TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tickets (
        ticket TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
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
    // The generic on exec() only names the row shape we selected; SQLite returns exactly these columns.
    const existing = sql
      .exec<{ encounter_id: string; owner: string }>(
        "SELECT encounter_id, owner FROM encounter",
      )
      .toArray()[0];
    if (existing !== undefined && existing.encounter_id !== encounterId) {
      throw new Error(
        `Durable Object holds ${existing.encounter_id}, not ${encounterId}`,
      );
    }
    if (existing !== undefined && existing.owner !== owner) {
      return { ok: false, reason: "not_owner" };
    }
    if (existing === undefined) {
      sql.exec(
        "INSERT INTO encounter (id, encounter_id, owner, started_at, status) VALUES (1, ?, ?, ?, 'open')",
        encounterId,
        owner,
        new Date(nowMs).toISOString(),
      );
    }
    sql.exec("DELETE FROM tickets WHERE expires_at <= ?", nowMs);
    const ticket = newTicket();
    sql.exec(
      "INSERT INTO tickets (ticket, expires_at) VALUES (?, ?)",
      ticket,
      nowMs + TICKET_TTL_MS,
    );
    return { ok: true, ticket, created: existing === undefined };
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

function newTicket(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
