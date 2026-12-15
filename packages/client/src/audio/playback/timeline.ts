import type { AudioWindowRef, SummaryLine } from "@rearview/shared";

/** One window placed on the AudioContext clock (seconds) and on the encounter clock (ms). */
export interface ScheduledWindow {
  startS: number;
  endS: number;
  /** Encounter time at `startS`: the window's start, or later when playback began inside it. */
  encStartMs: number;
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
