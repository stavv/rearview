/** How long a WebSocket ticket stays valid. */
export const TICKET_TTL_MS = 30_000;

/** A new single-use ticket; expired ones are cleared first. */
export function issueTicket(sql: SqlStorage, nowMs: number): string {
  sql.exec("DELETE FROM tickets WHERE expires_at <= ?", nowMs);
  const ticket = newTicket();
  sql.exec(
    "INSERT INTO tickets (ticket, expires_at) VALUES (?, ?)",
    ticket,
    nowMs + TICKET_TTL_MS,
  );
  return ticket;
}

/** Burns the ticket. True when it existed and had not expired. */
export function consumeTicket(
  sql: SqlStorage,
  ticket: string,
  nowMs: number,
): boolean {
  const row = sql
    .exec<{ expires_at: number }>(
      "DELETE FROM tickets WHERE ticket = ? RETURNING expires_at",
      ticket,
    )
    .toArray()[0];
  return row !== undefined && row.expires_at > nowMs;
}

function newTicket(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
