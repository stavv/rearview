import type { SummaryLine } from "@rearview/shared";
import { type Api, ApiError } from "./api";

/** One window placed on the AudioContext clock, in seconds. */
export interface ScheduledWindow {
  seq: number;
  startS: number;
  endS: number;
}

/**
 * The windows to play: every seq from 0 to the last timeline line. Silent windows have no line
 * but must still play, so the stop sounds continuous. Silence after the last line is skipped.
 */
export function playbackSeqs(timeline: SummaryLine[]): number[] {
  if (timeline.length === 0) return [];
  const last = Math.max(...timeline.map((line) => line.seq));
  return Array.from({ length: last + 1 }, (_, seq) => seq);
}

/** The window playing at `timeS`, or null between or outside windows. */
export function seqAt(
  windows: ScheduledWindow[],
  timeS: number,
): number | null {
  const playing = windows.find((w) => timeS >= w.startS && timeS < w.endS);
  return playing?.seq ?? null;
}

/**
 * The line to highlight while window `seq` plays: the latest line at or before it, so a silent
 * window keeps the previous line lit, like lyrics between verses.
 */
export function activeLineSeq(
  lineSeqs: number[],
  seq: number | null,
): number | null {
  if (seq === null) return null;
  let active: number | null = null;
  for (const lineSeq of lineSeqs) {
    if (lineSeq <= seq && (active === null || lineSeq > active))
      active = lineSeq;
  }
  return active;
}

export type PlayerState =
  "idle" | "loading" | "playing" | "paused" | "ended" | "error";

export interface PlayerEvents {
  onState: (state: PlayerState) => void;
  /** The window now playing, or null when none is. */
  onSeq: (seq: number | null) => void;
}

/** Seconds of audio kept scheduled ahead of the playhead; the rest is fetched as it nears. */
const LOOKAHEAD_S = 8;
/** Windows fetched ahead of the one being scheduled. */
const PREFETCH = 2;
const TICK_MS = 100;

/**
 * Plays the stored windows back to back with Web Audio, so there is no gap between them.
 * Audio is fetched with the Bearer header (an `<audio src>` can't send it) and decoded once.
 */
export class ContinuousPlayer {
  private context: AudioContext | null = null;
  private readonly buffers = new Map<number, Promise<AudioBuffer | null>>();
  private scheduled: (ScheduledWindow & { source: AudioBufferSourceNode })[] =
    [];
  /** Bumped on every seek or stop; an older scheduling loop sees it and quits. */
  private generation = 0;
  private finishedAtS: number | null = null;
  private timer: number | null = null;
  private state: PlayerState = "idle";
  private lastSeq: number | null = null;

  constructor(
    private readonly api: Api,
    private readonly encounterId: string,
    private readonly seqs: number[],
    private readonly events: PlayerEvents,
  ) {}

  /** Play, pause or resume. Call from a tap: browsers only start audio after a user gesture. */
  toggle(): void {
    if (this.state === "playing" || this.state === "loading") {
      this.pause();
    } else if (this.state === "paused") {
      this.resume();
    } else {
      // After an error, carry on where it stopped; otherwise start from the beginning.
      const from =
        this.state === "error" && this.lastSeq !== null
          ? this.lastSeq
          : this.seqs[0];
      if (from !== undefined) this.playFrom(from);
    }
  }

  /** Starts playback at window `seq` (a tap on a line). */
  playFrom(seq: number): void {
    const index = this.seqs.indexOf(seq);
    if (index === -1) return;
    const context = this.ensureContext();
    // Resume inside the tap itself; after an await, iOS may refuse.
    logFailure(context.resume(), "resume audio");
    this.stopSources();
    const generation = ++this.generation;
    this.finishedAtS = null;
    this.setState("loading");
    this.startTicking();
    this.schedule(generation, index).catch((error: unknown) => {
      if (generation !== this.generation) return;
      console.error("Playback failed", error);
      this.stopSources();
      this.setState("error");
    });
  }

  pause(): void {
    if (this.context === null) return;
    logFailure(this.context.suspend(), "pause audio");
    this.setState("paused");
  }

  resume(): void {
    if (this.context === null) return;
    logFailure(this.context.resume(), "resume audio");
    this.setState("playing");
  }

  dispose(): void {
    this.generation++;
    this.stopSources();
    this.stopTicking();
    if (this.context !== null) logFailure(this.context.close(), "close audio");
    this.context = null;
    this.buffers.clear();
  }

  private ensureContext(): AudioContext {
    this.context ??= new AudioContext();
    return this.context;
  }

  /** Queues windows from `index` on, staying LOOKAHEAD_S ahead of the playhead. */
  private async schedule(generation: number, index: number): Promise<void> {
    const context = this.ensureContext();
    let at = context.currentTime + 0.1;
    for (let i = index; i < this.seqs.length; i++) {
      const seq = this.seqs[i];
      if (seq === undefined) break;
      // currentTime stands still while paused, so this also waits through a pause.
      while (at - context.currentTime > LOOKAHEAD_S) {
        await delay(250);
        if (generation !== this.generation) return;
      }
      for (const next of this.seqs.slice(i + 1, i + 1 + PREFETCH)) {
        // Prefetch only; a failure surfaces when that window is scheduled.
        this.load(next).catch(() => {});
      }
      const buffer = await this.load(seq);
      if (generation !== this.generation) return;
      // A window that was never stored (404) is skipped.
      if (buffer === null) continue;
      // A slow fetch let the playhead pass `at`: start right away (a short gap, not an overlap).
      at = Math.max(at, context.currentTime + 0.02);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start(at);
      this.scheduled.push({
        seq,
        startS: at,
        endS: at + buffer.duration,
        source,
      });
      at += buffer.duration;
      if (this.state === "loading") this.setState("playing");
    }
    this.finishedAtS = at;
  }

  private load(seq: number): Promise<AudioBuffer | null> {
    let pending = this.buffers.get(seq);
    if (pending === undefined) {
      pending = this.fetchAndDecode(seq);
      this.buffers.set(seq, pending);
      // A failed fetch may be retried on the next play.
      pending.catch(() => this.buffers.delete(seq));
    }
    return pending;
  }

  private async fetchAndDecode(seq: number): Promise<AudioBuffer | null> {
    let blob: Blob;
    try {
      blob = await this.api.getAudio(this.encounterId, seq);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
    return this.ensureContext().decodeAudioData(await blob.arrayBuffer());
  }

  private stopSources(): void {
    for (const { source } of this.scheduled) {
      source.onended = null;
      try {
        source.stop();
      } catch (error) {
        // stop() throws only for a source that never started; there is nothing to stop then.
        if (
          !(error instanceof DOMException && error.name === "InvalidStateError")
        )
          throw error;
      }
      source.disconnect();
    }
    this.scheduled = [];
  }

  private startTicking(): void {
    if (this.timer !== null) return;
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
  }

  private stopTicking(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private tick(): void {
    if (this.context === null) return;
    const now = this.context.currentTime;
    const seq = seqAt(this.scheduled, now);
    if (seq !== this.lastSeq) {
      this.lastSeq = seq;
      this.events.onSeq(seq);
    }
    if (this.finishedAtS !== null && now >= this.finishedAtS) {
      this.stopSources();
      this.stopTicking();
      this.setState("ended");
    }
  }

  private setState(state: PlayerState): void {
    if (state === this.state) return;
    this.state = state;
    this.events.onState(state);
  }
}

function logFailure(promise: Promise<void>, what: string): void {
  promise.catch((error: unknown) => console.error(`Could not ${what}`, error));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
