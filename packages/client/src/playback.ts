import type {
  AudioWindowRef,
  CoachingLine,
  SummaryLine,
} from "@rearview/shared";
import { type Api, ApiError } from "./api";

/** One window placed on the AudioContext clock (seconds) and on the encounter clock (ms). */
export interface ScheduledWindow {
  startS: number;
  endS: number;
  /** Encounter time at `startS`: the window's start, or later when playback began inside it. */
  encStartMs: number;
}

export type TranscriptItem =
  | { kind: "spoken"; index: number; line: SummaryLine }
  | { kind: "coach"; line: CoachingLine };

/** Spoken lines and coaching lines in one list, by time; a spoken line comes first on a tie. */
export function transcriptItems(
  timeline: SummaryLine[],
  coaching: CoachingLine[],
): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  let c = 0;
  for (const [index, line] of timeline.entries()) {
    for (; c < coaching.length; c++) {
      const coach = coaching[c];
      if (coach === undefined || coach.tMs >= line.startMs) break;
      items.push({ kind: "coach", line: coach });
    }
    items.push({ kind: "spoken", index, line });
  }
  for (const coach of coaching.slice(c))
    items.push({ kind: "coach", line: coach });
  return items;
}

/**
 * The windows to play, in time order. Silent windows play too, so the stop sounds continuous;
 * windows that start after the last line ends are skipped.
 */
export function playableWindows(
  audio: AudioWindowRef[],
  timeline: SummaryLine[],
): AudioWindowRef[] {
  const sorted = [...audio].sort((a, b) => a.startMs - b.startMs);
  if (timeline.length === 0) return sorted;
  const lastEnd = Math.max(...timeline.map((line) => line.endMs));
  return sorted.filter((w) => w.startMs < lastEnd);
}

/** The window holding `ms`, else the next one after it; -1 when `ms` is past them all. */
export function windowIndexAt(windows: AudioWindowRef[], ms: number): number {
  const inside = windows.findIndex((w) => ms >= w.startMs && ms < w.endMs);
  return inside !== -1 ? inside : windows.findIndex((w) => w.startMs > ms);
}

/**
 * Encounter time (ms) at AudioContext time `timeS`: inside a window, its start plus the offset;
 * between windows, the end of the last one played; before the first, its start.
 */
export function positionMs(
  windows: ScheduledWindow[],
  timeS: number,
): number | null {
  let position: number | null = null;
  for (const w of windows) {
    if (timeS < w.startS) {
      position ??= w.encStartMs;
      break;
    }
    position = w.encStartMs + (Math.min(timeS, w.endS) - w.startS) * 1000;
  }
  return position;
}

/**
 * The line to highlight at encounter time `ms`: the latest line that started by then, so a
 * pause keeps the previous line lit, like lyrics between verses.
 */
export function activeLineIndex(
  lines: { startMs: number }[],
  ms: number,
): number | null {
  let active: number | null = null;
  for (const [i, line] of lines.entries()) {
    if (line.startMs > ms) break;
    active = i;
  }
  return active;
}

export type PlayerState =
  "idle" | "loading" | "playing" | "paused" | "ended" | "error";

export interface PlayerEvents {
  onState: (state: PlayerState) => void;
  /** Encounter time of the playhead, in ms. */
  onTime: (ms: number) => void;
}

/** Seconds of audio kept scheduled ahead of the playhead; the rest is fetched as it nears. */
const LOOKAHEAD_S = 8;
/** Windows fetched ahead of the one being scheduled. */
const PREFETCH = 2;
const TICK_MS = 100;

/**
 * Plays the stored windows back to back with Web Audio, so there is no gap between them, and can
 * start anywhere inside a window. Audio is fetched with the Bearer header (an `<audio src>` can't
 * send it) and decoded once.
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
  /** The last position heard, so a retry after an error carries on from there. */
  private lastMs: number | null = null;

  constructor(
    private readonly api: Api,
    private readonly encounterId: string,
    private readonly windows: AudioWindowRef[],
    private readonly events: PlayerEvents,
  ) {}

  /** Length of the stop in encounter time: the end of the last window. */
  get totalMs(): number {
    return this.windows[this.windows.length - 1]?.endMs ?? 0;
  }

  /** Play, pause or resume. Call from a tap: browsers only start audio after a user gesture. */
  toggle(): void {
    if (this.state === "playing" || this.state === "loading") {
      this.pause();
    } else if (this.state === "paused") {
      this.resume();
    } else {
      const from =
        this.state === "error" && this.lastMs !== null
          ? this.lastMs
          : this.windows[0]?.startMs;
      if (from !== undefined) this.playFrom(from);
    }
  }

  /** Starts playback at encounter time `ms`, even in the middle of a window. */
  playFrom(ms: number): void {
    const index = windowIndexAt(this.windows, ms);
    const window = this.windows[index];
    if (window === undefined) return;
    const context = this.ensureContext();
    // Resume inside the tap itself; after an await, iOS may refuse.
    logFailure(context.resume(), "resume audio");
    this.stopSources();
    const generation = ++this.generation;
    this.finishedAtS = null;
    const offsetMs = Math.max(0, ms - window.startMs);
    this.lastMs = window.startMs + offsetMs;
    this.events.onTime(this.lastMs);
    this.setState("loading");
    this.startTicking();
    this.schedule(generation, index, offsetMs).catch((error: unknown) => {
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

  /** Queues windows from `index` on (the first from `offsetMs`), LOOKAHEAD_S ahead of the playhead. */
  private async schedule(
    generation: number,
    index: number,
    offsetMs: number,
  ): Promise<void> {
    const context = this.ensureContext();
    let at = context.currentTime + 0.1;
    let offsetS = offsetMs / 1000;
    for (let i = index; i < this.windows.length; i++) {
      const window = this.windows[i];
      if (window === undefined) break;
      // currentTime stands still while paused, so this also waits through a pause.
      while (at - context.currentTime > LOOKAHEAD_S) {
        await delay(250);
        if (generation !== this.generation) return;
      }
      for (const next of this.windows.slice(i + 1, i + 1 + PREFETCH)) {
        // Prefetch only; a failure surfaces when that window is scheduled.
        this.load(next.seq).catch(() => {});
      }
      const buffer = await this.load(window.seq);
      if (generation !== this.generation) return;
      const skipS = offsetS;
      offsetS = 0;
      // A window that was never stored (404), or a start past its end, is skipped.
      if (buffer === null || skipS >= buffer.duration) continue;
      // A slow fetch let the playhead pass `at`: start right away (a short gap, not an overlap).
      at = Math.max(at, context.currentTime + 0.02);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start(at, skipS);
      const playedS = buffer.duration - skipS;
      this.scheduled.push({
        startS: at,
        endS: at + playedS,
        encStartMs: window.startMs + skipS * 1000,
        source,
      });
      at += playedS;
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
    const position = positionMs(this.scheduled, now);
    if (position !== null && this.state === "playing") {
      this.lastMs = position;
      this.events.onTime(position);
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
