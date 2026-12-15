/** A word with times relative to the audio sent to STT, in ms. */
export interface SttWord {
  text: string;
  startMs: number;
  endMs: number;
}

/** A word with times from encounter start, in ms. */
export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface WindowRange {
  tStartMs: number;
  tEndMs: number;
}

/**
 * Maps STT words to encounter time and keeps the ones that belong to this window.
 * The audio sent to STT started `overlapMs` before the window, so a word is kept only when its
 * midpoint falls in [tStartMs, tEndMs): words in the overlap were already kept by the previous window,
 * and a word cut at the end is kept by the next one.
 */
export function wordsInWindow(
  words: SttWord[],
  overlapMs: number,
  window: WindowRange,
): TimedWord[] {
  const origin = window.tStartMs - overlapMs;
  const kept: TimedWord[] = [];
  for (const word of words) {
    const startMs = origin + word.startMs;
    const endMs = origin + word.endMs;
    const mid = (startMs + endMs) / 2;
    if (mid >= window.tStartMs && mid < window.tEndMs)
      kept.push({ text: word.text, startMs, endMs });
  }
  return kept;
}

export function joinWords(words: { text: string }[]): string {
  return words
    .map((w) => w.text.trim())
    .filter((t) => t !== "")
    .join(" ");
}

/** Context for the next STT call: the last sentence of the previous window, at most `maxChars`. */
export function lastSentence(text: string, maxChars = 200): string {
  const trimmed = text.trim();
  const sentences = trimmed.split(/(?<=[.!?])\s+/);
  const last = sentences[sentences.length - 1] ?? "";
  return last.length <= maxChars ? last : last.slice(last.length - maxChars);
}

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
