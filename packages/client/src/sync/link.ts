import {
  type AudioWindowHeader,
  type CoachMessage,
  type DegradedReason,
  type EncounterStatus,
  type EndMessage,
  encodeAudioFrame,
  TICKET_PARAM,
} from "@rearview/shared";
import { type Api, ApiError, socketUrl } from "../api/api";
import { parseServerMessage } from "../api/parse/server-message";
import { backoffDelay, RECONNECT_BACKOFF } from "./backoff";
import type { LocalBuffer, StoredWindow } from "./store";

export interface LinkEvents {
  onOpen?(): void;
  onClose?(): void;
  onAck?(seq: number): void;
  onCoach?(message: CoachMessage): void;
  onDegraded?(reason: DegradedReason): void;
  onEnded?(status: EncounterStatus): void;
  /** The server refused the encounter; the link stops reconnecting. */
  onFatal?(error: unknown): void;
}

const POLL_MS = 250;

/** 4xx answers that a retry won't fix. 401 here means the refreshed token was refused too. */
function isFatal(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function header(window: StoredWindow): AudioWindowHeader {
  return {
    type: "audio",
    seq: window.seq,
    tStartMs: window.tStartMs,
    tEndMs: window.tEndMs,
  };
}

/**
 * The live connection for one encounter. Each (re)connect POSTs for a fresh single-use ticket,
 * then sends every unacked window from the local buffer in seq order. Windows are deleted
 * from the buffer only on ack. A close without `close()` reconnects with backoff.
 */
export class EncounterLink {
  private ws: WebSocket | null = null;
  private attempt = 0;
  /** Highest seq sent on the current socket; -1 after each (re)connect. */
  private cursor = -1;
  private pumping = false;
  private pumpAgain = false;
  private closed = false;
  private ended = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly openWaiters = new Set<(open: boolean) => void>();
  private readonly endedWaiters = new Set<() => void>();

  constructor(
    private readonly encounterId: string,
    private readonly api: Api,
    private readonly buffer: LocalBuffer,
    private readonly events: LinkEvents,
  ) {}

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  start(): void {
    this.connect().catch((error: unknown) => {
      console.error("Connect failed", error);
      this.scheduleReconnect();
    });
  }

  /** A new window is in the local buffer. */
  windowSaved(): void {
    this.pump();
  }

  /** Last resort when the local buffer couldn't store a window: send it from memory. */
  sendUnbuffered(window: StoredWindow): void {
    if (!this.ws || !this.isOpen) {
      console.error(`Window ${window.seq} was neither stored nor sent`);
      return;
    }
    this.ws.send(encodeAudioFrame(header(window), new Uint8Array(window.wav)));
  }

  /** Sends `{ type: "end" }`. False when no socket is open. */
  sendEnd(): boolean {
    if (!this.ws || !this.isOpen) return false;
    const message: EndMessage = { type: "end" };
    this.ws.send(JSON.stringify(message));
    return true;
  }

  waitForOpen(timeoutMs: number): Promise<boolean> {
    if (this.isOpen) return Promise.resolve(true);
    if (this.closed) return Promise.resolve(false);
    return new Promise((resolve) => {
      const finish = (open: boolean) => {
        clearTimeout(timer);
        this.openWaiters.delete(finish);
        resolve(open);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      this.openWaiters.add(finish);
    });
  }

  /** Resolves true once every window of this encounter is acked, false on timeout. */
  async waitForAcks(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if ((await this.buffer.countWindows(this.encounterId)) === 0) return true;
      if (Date.now() >= deadline) return false;
      await sleep(POLL_MS);
    }
  }

  /** Resolves true when the server answers `ended`, false on timeout. */
  waitForEnded(timeoutMs: number): Promise<boolean> {
    if (this.ended) return Promise.resolve(true);
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.endedWaiters.delete(finish);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.endedWaiters.delete(finish);
        resolve(false);
      }, timeoutMs);
      this.endedWaiters.add(finish);
    });
  }

  /** Stops for good: no more reconnects. Unacked windows stay in the local buffer. */
  close(): void {
    this.closed = true;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000, "done");
    for (const waiter of [...this.openWaiters]) waiter(false);
  }

  private async connect(): Promise<void> {
    if (this.closed) return;
    let ticket: string;
    try {
      ticket = (await this.api.createEncounter(this.encounterId)).ticket;
    } catch (error) {
      if (isFatal(error)) {
        console.error("Server refused the encounter", error);
        this.close();
        this.events.onFatal?.(error);
        return;
      }
      console.warn("Could not get a socket ticket; will retry", error);
      this.scheduleReconnect();
      return;
    }
    if (this.closed) return;

    const ws = new WebSocket(
      socketUrl(this.encounterId, ticket, TICKET_PARAM, location.href),
    );
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      if (this.closed) {
        ws.close(1000, "done");
        return;
      }
      this.ws = ws;
      this.attempt = 0;
      this.cursor = -1;
      this.events.onOpen?.();
      for (const waiter of [...this.openWaiters]) waiter(true);
      this.pump();
    };
    ws.onmessage = (event: MessageEvent<unknown>) => this.onMessage(event.data);
    ws.onerror = () => {
      // A close event always follows an error; reconnecting happens there.
      console.warn("WebSocket error");
    };
    ws.onclose = (event) => {
      const wasCurrent = this.ws === ws;
      if (wasCurrent) {
        this.ws = null;
        this.events.onClose?.();
      }
      if (!this.closed) {
        console.warn(`WebSocket closed (${event.code}); reconnecting`);
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) return;
    const delay = backoffDelay(this.attempt++, RECONNECT_BACKOFF);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.start();
    }, delay);
  }

  /** Sends buffered windows after the cursor, in seq order. Never runs twice at once. */
  private pump(): void {
    if (this.pumping) {
      this.pumpAgain = true;
      return;
    }
    this.pumping = true;
    this.sendPending()
      .catch((error: unknown) => {
        console.error("Could not send buffered windows", error);
      })
      .finally(() => {
        this.pumping = false;
      });
  }

  private async sendPending(): Promise<void> {
    do {
      this.pumpAgain = false;
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const windows = await this.buffer.windowsAfter(
        this.encounterId,
        this.cursor,
      );
      for (const window of windows) {
        // The socket may have been replaced during the await; the new one starts over.
        if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) break;
        ws.send(encodeAudioFrame(header(window), new Uint8Array(window.wav)));
        this.cursor = window.seq;
      }
    } while (this.pumpAgain);
  }

  private onMessage(data: unknown): void {
    if (typeof data !== "string") {
      console.warn("Ignoring a binary message from the server");
      return;
    }
    const parsed = parseServerMessage(data);
    if (!parsed.ok) {
      console.warn("Ignoring a bad server message:", parsed.error);
      return;
    }
    const message = parsed.value;
    switch (message.type) {
      case "ack":
        this.buffer.deleteWindow(this.encounterId, message.seq).then(
          () => this.events.onAck?.(message.seq),
          (error: unknown) => {
            console.error(`Could not drop acked window ${message.seq}`, error);
          },
        );
        break;
      case "coach":
        this.events.onCoach?.(message);
        break;
      case "degraded":
        this.events.onDegraded?.(message.reason);
        break;
      case "ended":
        this.ended = true;
        for (const waiter of [...this.endedWaiters]) waiter();
        this.events.onEnded?.(message.status);
        break;
    }
  }
}
