/**
 * Follows which signature line the user is reading, from the mic's meter level alone: no
 * speech recognition, so nothing leaves the phone. A line ends at a pause after speech.
 * It is only a guide: the server checks the whole recording, and the user can tap a line.
 */

export interface LineFollowerOptions {
  /** Meter level (0..1) at or above which a reading counts as speech. */
  speechLevel: number;
  /** Speech needed on a line before a pause can end it. */
  minSpeechMs: number;
  /** Silence after that speech that moves to the next line. */
  pauseMs: number;
  /** Longest gap between two readings that counts; longer gaps (a stalled tab) count as this. */
  maxStepMs: number;
}

export const LINE_FOLLOWER: LineFollowerOptions = {
  speechLevel: 0.4,
  minSpeechMs: 1000,
  pauseMs: 600,
  maxStepMs: 250,
};

export class LineFollower {
  private line = 0;
  private speechMs = 0;
  private silenceMs = 0;
  private lastAt: number | null = null;

  constructor(
    private readonly lineCount: number,
    private readonly options: LineFollowerOptions = LINE_FOLLOWER,
  ) {}

  get current(): number {
    return this.line;
  }

  get isLast(): boolean {
    return this.line >= this.lineCount - 1;
  }

  /** Feeds one meter reading; true when this moved to the next line. */
  onLevel(level: number, nowMs: number): boolean {
    const step =
      this.lastAt === null
        ? 0
        : Math.min(Math.max(nowMs - this.lastAt, 0), this.options.maxStepMs);
    this.lastAt = nowMs;
    if (level >= this.options.speechLevel) {
      this.speechMs += step;
      this.silenceMs = 0;
      return false;
    }
    this.silenceMs += step;
    const lineRead =
      this.speechMs >= this.options.minSpeechMs &&
      this.silenceMs >= this.options.pauseMs;
    if (!lineRead || this.isLast) return false;
    this.jumpTo(this.line + 1);
    return true;
  }

  /** The user tapped a line: follow from there. */
  jumpTo(line: number): void {
    this.line = Math.max(0, Math.min(this.lineCount - 1, line));
    this.speechMs = 0;
    this.silenceMs = 0;
  }
}
