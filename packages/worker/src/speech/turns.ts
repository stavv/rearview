import type { TimedWord } from "./words";

/** Pause that ends a speaking turn. */
export const TURN_GAP_MS = 1000;

export interface TurnProgress {
  /** Turns that ended, oldest first. */
  completed: TimedWord[][];
  /** Words of the turn still going at the end of the window. */
  pending: TimedWord[];
}

/**
 * Splits speech into turns at pauses of at least `gapMs`. A turn still going at the window's end
 * stays pending until a later window shows the pause.
 */
export function advanceTurns(
  pending: TimedWord[],
  windowWords: TimedWord[],
  windowEndMs: number,
  gapMs: number = TURN_GAP_MS,
): TurnProgress {
  const words = [...pending, ...windowWords];
  const turns: TimedWord[][] = [];
  let current: TimedWord[] = [];
  for (const word of words) {
    const previous = current[current.length - 1];
    if (previous !== undefined && word.startMs - previous.endMs >= gapMs) {
      turns.push(current);
      current = [];
    }
    current.push(word);
  }
  const last = current[current.length - 1];
  if (last !== undefined && windowEndMs - last.endMs >= gapMs) {
    turns.push(current);
    current = [];
  }
  return { completed: turns, pending: current };
}
