import type { ServerMessage } from "@rearview/shared";

/** Close code sent to a socket replaced by a newer connection of the same encounter. */
export const CLOSE_REPLACED = 4000;

/** Close code when a window couldn't be stored: the client reconnects and resends it. */
export const CLOSE_STORAGE_FAILED = 1011;

/** Close code for a socket whose stop was deleted (account deletion). */
export const CLOSE_DELETED = 4001;

/**
 * Sends to one socket. A socket that is closing throws on send; the message is then dropped
 * and logged, since the client gets it again (or no longer needs it) after a reconnect.
 */
export function send(ws: WebSocket, message: ServerMessage): void {
  try {
    ws.send(JSON.stringify(message));
  } catch (error) {
    console.error(`Could not send "${message.type}"`, error);
  }
}
