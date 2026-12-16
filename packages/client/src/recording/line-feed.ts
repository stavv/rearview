import type { ToastContent } from "../ui/toast";

/** A line Rearview shows, with when it came (milliseconds since Start). */
export interface TimedLine extends ToastContent {
  atMs: number;
}

/**
 * The lines of one stop, in order, and listeners for new ones. The coaching screen opens after
 * the first line ("Stay calm…") was sent, so it starts from `lines`.
 */
export class LineFeed {
  private readonly all: TimedLine[] = [];
  private readonly listeners = new Set<(line: TimedLine) => void>();

  get lines(): readonly TimedLine[] {
    return this.all;
  }

  publish(line: TimedLine): void {
    this.all.push(line);
    for (const listener of this.listeners) listener(line);
  }

  /** Returns an unsubscribe function. */
  subscribe(listener: (line: TimedLine) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** What the coaching screen shows: the big line, and the small status line under the top row. */
export interface CoachView {
  main: TimedLine | null;
  status: string | null;
}

export const EMPTY_VIEW: CoachView = { main: null, status: null };

/**
 * A quiet line ("Still listening.") goes to the status line and leaves the big line alone, so a
 * heartbeat never hides coaching. Any other line takes the big area. Either way the next line
 * clears the status.
 */
export function applyLine(view: CoachView, line: TimedLine): CoachView {
  return line.quiet
    ? { main: view.main, status: line.text }
    : { main: line, status: null };
}
