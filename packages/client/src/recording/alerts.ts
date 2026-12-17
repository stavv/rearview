import type { DegradedReason } from "@rearview/shared";

/** Every line Rearview says on its own. Coaching lines come from the server. */
export const LINES = {
  start: "Stay calm, keep your hands visible. Rearview is listening.",
  heartbeat: "Still listening.",
  lost: "I've lost connection. Stay calm, keep your hands visible.",
  recovered: "Connected again.",
  micEnded: "I can't hear anymore. Stay calm, keep your hands visible.",
  degraded:
    "Coaching is unavailable. Rearview is still recording. Stay calm and keep your hands visible.",
  micUnavailable:
    "I can't use the microphone, so Rearview is not recording. Stay calm and keep your hands visible.",
} as const;

export interface Utterance {
  text: string;
  /** Quiet lines are spoken softly and never interrupt other speech. */
  quiet: boolean;
}

export interface AlertTimings {
  /** Heartbeat after this long without any speech, while acks arrive. */
  heartbeatMs: number;
  /** "Lost connection" when the oldest unacked window is older than this. */
  ackStaleMs: number;
  /** "Lost connection" when the socket has been closed this long (a quick reconnect stays silent). */
  closedGraceMs: number;
}

export const DEFAULT_TIMINGS: AlertTimings = {
  heartbeatMs: 30_000,
  ackStaleMs: 15_000,
  closedGraceMs: 5_000,
};

/**
 * Decides when the client says something on its own: heartbeat, failure alerts, recovery.
 * It runs on the client so it still works when the backend stalls. Pure: the caller passes
 * the time and outputs what it returns.
 */
export class AlertMonitor {
  /** seq → when the window was saved. */
  private readonly unacked = new Map<number, number>();
  private lastAckAt: number | null = null;
  private lastSpeechAt: number;
  private socketOpen = false;
  /** When the socket was last seen closed (start counts as closed). */
  private closedSince: number | null;
  private lostAnnounced = false;
  private micAnnounced = false;
  private readonly degradedAnnounced = new Set<DegradedReason>();

  constructor(
    now: number,
    private readonly timings: AlertTimings = DEFAULT_TIMINGS,
  ) {
    this.lastSpeechAt = now;
    this.closedSince = now;
  }

  windowSaved(seq: number, now: number): void {
    this.unacked.set(seq, now);
  }

  acked(seq: number, now: number): void {
    this.unacked.delete(seq);
    this.lastAckAt = now;
  }

  /** Any line was spoken (a coaching line, or one this monitor returned). */
  spoke(now: number): void {
    this.lastSpeechAt = now;
  }

  socketOpened(): void {
    this.socketOpen = true;
    this.closedSince = null;
  }

  socketClosed(now: number): void {
    if (this.socketOpen || this.closedSince === null) this.closedSince = now;
    this.socketOpen = false;
  }

  micEnded(now: number): Utterance | null {
    if (this.micAnnounced) return null;
    this.micAnnounced = true;
    return this.say(LINES.micEnded, false, now);
  }

  degraded(reason: DegradedReason, now: number): Utterance | null {
    if (this.degradedAnnounced.has(reason)) return null;
    this.degradedAnnounced.add(reason);
    return this.say(LINES.degraded, false, now);
  }

  /** Call about once a second. `speaking` is whether speech is playing right now. */
  tick(now: number, speaking: boolean): Utterance | null {
    const lost = this.isLost(now);
    if (lost && !this.lostAnnounced) {
      this.lostAnnounced = true;
      return this.say(LINES.lost, false, now);
    }
    if (!lost && this.lostAnnounced) {
      this.lostAnnounced = false;
      return speaking ? null : this.say(LINES.recovered, true, now);
    }
    if (
      !lost &&
      !speaking &&
      this.lastAckAt !== null &&
      now - this.lastAckAt <= this.timings.heartbeatMs &&
      now - this.lastSpeechAt >= this.timings.heartbeatMs
    ) {
      return this.say(LINES.heartbeat, true, now);
    }
    return null;
  }

  private isLost(now: number): boolean {
    if (
      !this.socketOpen &&
      this.closedSince !== null &&
      now - this.closedSince >= this.timings.closedGraceMs
    ) {
      return true;
    }
    for (const savedAt of this.unacked.values()) {
      if (now - savedAt > this.timings.ackStaleMs) return true;
    }
    return false;
  }

  private say(text: string, quiet: boolean, now: number): Utterance {
    this.lastSpeechAt = now;
    return { text, quiet };
  }
}
