import type { Speaker, SummaryLine } from "@rearview/shared";
import { joinWords, type TimedWord } from "../speech/words";
import type { AudioPart, PartLayout } from "./combined-audio";
import type { DiarizedWord } from "./nova";

/*
 * Turns voice numbers into lines. The signature's voice number is the user everywhere in the
 * same file. Whisper's words are then placed on the voice that spoke at their midpoint, and a
 * line ends where the voice changes, so two people's words never share a line.
 */

/** The voice that matched the voice signature. */
export const SIGNATURE_VOICE = "you";

/** Share of the signature's words that must carry one voice number for it to count. */
export const SIGNATURE_MAJORITY = 0.75;

/** A word this far from any voice still takes the nearest one. */
export const SNAP_MS = 1000;

/** A pause this long starts a new line even when the voice stays the same. */
export const LINE_PAUSE_MS = 1500;

/** One voice speaking without a break, in ms from encounter start. */
export interface VoiceSpan {
  startMs: number;
  endMs: number;
  voice: string;
}

/** The voice number that read the signature, or null when no number clearly did. */
export function signatureSpeaker(
  words: DiarizedWord[],
  cutMs: number,
): number | null {
  const counts = new Map<number, number>();
  let total = 0;
  for (const word of words) {
    if (word.startMs >= cutMs) continue;
    counts.set(word.speaker, (counts.get(word.speaker) ?? 0) + 1);
    total++;
  }
  let best: number | null = null;
  let bestCount = 0;
  for (const [speaker, count] of counts) {
    if (count > bestCount) {
      best = speaker;
      bestCount = count;
    }
  }
  return total > 0 && bestCount / total >= SIGNATURE_MAJORITY ? best : null;
}

/**
 * Voice spans of one part, in encounter time. Voices get the label `${prefix}${number}`, or
 * SIGNATURE_VOICE for the signature's number. The signature's own words are dropped.
 */
export function voiceSpans(
  words: DiarizedWord[],
  part: Pick<AudioPart, "startMs">,
  layout: PartLayout,
  prefix: string,
): VoiceSpan[] {
  const user = signatureSpeaker(words, layout.signatureCutMs);
  const spans: VoiceSpan[] = [];
  for (const word of words) {
    if (word.startMs < layout.signatureCutMs) continue;
    const voice =
      word.speaker === user ? SIGNATURE_VOICE : `${prefix}${word.speaker}`;
    const startMs = word.startMs - layout.stopOffsetMs + part.startMs;
    const endMs = word.endMs - layout.stopOffsetMs + part.startMs;
    const last = spans[spans.length - 1];
    if (last !== undefined && last.voice === voice) last.endMs = endMs;
    else spans.push({ startMs, endMs, voice });
  }
  return spans;
}

/** The voice speaking at the word's midpoint, else the nearest within SNAP_MS, else null. */
export function voiceOf(word: TimedWord, spans: VoiceSpan[]): string | null {
  const mid = (word.startMs + word.endMs) / 2;
  // Last span that starts at or before the midpoint (spans are in time order).
  let low = 0;
  let high = spans.length - 1;
  let at = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((spans[middle]?.startMs ?? 0) <= mid) {
      at = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const before = spans[at];
  if (before !== undefined && mid <= before.endMs) return before.voice;
  const after = spans[at + 1];
  const gapBefore =
    before === undefined ? Number.POSITIVE_INFINITY : mid - before.endMs;
  const gapAfter =
    after === undefined ? Number.POSITIVE_INFINITY : after.startMs - mid;
  if (Math.min(gapBefore, gapAfter) > SNAP_MS) return null;
  return gapBefore <= gapAfter
    ? (before?.voice ?? null)
    : (after?.voice ?? null);
}

/** Lines from Whisper's words: a new line at each voice change or long pause. */
export function voiceLines(
  words: TimedWord[],
  spans: VoiceSpan[],
  names: Record<string, Speaker>,
): SummaryLine[] {
  const lines: SummaryLine[] = [];
  let current: { voice: string | null; words: TimedWord[] } | null = null;
  const close = (): void => {
    const first = current?.words[0];
    const last = current?.words[current.words.length - 1];
    if (current === null || first === undefined || last === undefined) return;
    lines.push({
      startMs: first.startMs,
      endMs: last.endMs,
      speaker:
        current.voice === null
          ? "unattributed"
          : (names[current.voice] ?? "unattributed"),
      text: joinWords(current.words),
    });
  };
  for (const word of words) {
    const voice = voiceOf(word, spans);
    const previous = current?.words[current.words.length - 1];
    if (
      current === null ||
      previous === undefined ||
      current.voice !== voice ||
      word.startMs - previous.endMs >= LINE_PAUSE_MS
    ) {
      close();
      current = { voice, words: [] };
    }
    current.words.push(word);
  }
  close();
  return lines;
}

/** Up to this many characters of each voice go to the LLM that names the voices. */
export const SAMPLE_CHARS = 600;

/** What each voice said, in order of first appearance, cut to SAMPLE_CHARS. */
export function voiceSamples(
  words: TimedWord[],
  spans: VoiceSpan[],
): { voice: string; text: string }[] {
  const texts = new Map<string, TimedWord[]>();
  for (const word of words) {
    const voice = voiceOf(word, spans);
    if (voice === null) continue;
    const list = texts.get(voice) ?? [];
    list.push(word);
    texts.set(voice, list);
  }
  return [...texts].map(([voice, list]) => ({
    voice,
    text: joinWords(list).slice(0, SAMPLE_CHARS),
  }));
}
