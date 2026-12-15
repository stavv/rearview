import type { Speaker, SummaryLine } from "@rearview/shared";
import type { RunModel } from "./coach";
import { joinWords, type TimedWord, TURN_GAP_MS } from "./transcript";

/*
 * Builds the conversation for the summary from the stored words. Windows are only how audio
 * travels; sentences cross their edges. The code cuts the words into short pieces, the LLM
 * groups neighbouring pieces into lines and names the speaker, and the code builds each line's
 * text from the words, so the model can never change what was said.
 */

/** One stored window, as the summary needs it. */
export interface LogRow {
  seq: number;
  tStartMs: number;
  tEndMs: number;
  /** Null when the window was never transcribed; "" when it had no speech. */
  text: string | null;
}

/** Shown for audio that has no transcript, so a lawyer knows to listen. */
export const NOT_TRANSCRIBED = "[audio not transcribed]";

/** A pause this long always ends a piece. */
export const PIECE_GAP_MS = 500;
/** A piece never grows past this, so one long run of speech can still be split. */
const PIECE_MAX_WORDS = 30;
/** Pieces per LLM call; a long stop takes several calls. */
export const BATCH_PIECES = 80;

/** A few words that belong together: no pause inside, no sentence end before the last word. */
export interface Piece {
  words: TimedWord[];
}

/** Lines over pieces `first`..`last` of one batch (indexes within the batch). */
export interface Group {
  first: number;
  last: number;
  speaker: Speaker;
}

/** `m:ss` from encounter start. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Cuts time-ordered words at pauses and after sentence ends. */
export function piecesOf(words: TimedWord[]): Piece[] {
  const pieces: Piece[] = [];
  let current: TimedWord[] = [];
  for (const word of words) {
    const previous = current[current.length - 1];
    if (
      previous !== undefined &&
      (word.startMs - previous.endMs >= PIECE_GAP_MS ||
        /[.?!]["')\]]*$/.test(previous.text.trim()) ||
        current.length >= PIECE_MAX_WORDS)
    ) {
      pieces.push({ words: current });
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) pieces.push({ words: current });
  return pieces;
}

export function batchesOf(pieces: Piece[]): Piece[][] {
  const batches: Piece[][] = [];
  for (let i = 0; i < pieces.length; i += BATCH_PIECES) {
    batches.push(pieces.slice(i, i + BATCH_PIECES));
  }
  return batches;
}

function startOf(piece: Piece): number {
  return piece.words[0]?.startMs ?? 0;
}

function endOf(piece: Piece): number {
  return piece.words[piece.words.length - 1]?.endMs ?? 0;
}

/** Without the LLM: a pause of a turn's length starts a new line, and nobody is named. */
export function fallbackGroups(pieces: Piece[]): Group[] {
  const groups: Group[] = [];
  for (const [i, piece] of pieces.entries()) {
    const previous = pieces[i - 1];
    const current = groups[groups.length - 1];
    if (
      current === undefined ||
      previous === undefined ||
      startOf(piece) - endOf(previous) >= TURN_GAP_MS
    ) {
      groups.push({ first: i, last: i, speaker: "unattributed" });
    } else {
      current.last = i;
    }
  }
  return groups;
}

/** Conversation lines from grouped pieces, plus one line per untranscribed window, by time. */
export function linesOf(
  batches: { pieces: Piece[]; groups: Group[] }[],
  rows: LogRow[],
): SummaryLine[] {
  const lines: SummaryLine[] = [];
  for (const { pieces, groups } of batches) {
    for (const group of groups) {
      const words = pieces
        .slice(group.first, group.last + 1)
        .flatMap((piece) => piece.words);
      const first = words[0];
      const last = words[words.length - 1];
      if (first === undefined || last === undefined) continue;
      lines.push({
        startMs: first.startMs,
        endMs: last.endMs,
        speaker: group.speaker,
        text: joinWords(words),
      });
    }
  }
  for (const row of rows) {
    if (row.text !== null) continue;
    lines.push({
      startMs: row.tStartMs,
      endMs: row.tEndMs,
      speaker: "unattributed",
      text: NOT_TRANSCRIBED,
    });
  }
  return lines.sort((a, b) => a.startMs - b.startMs);
}

const SPEAKERS: readonly Speaker[] = ["officer", "user", "unattributed"];

export const GROUPING_SCHEMA = {
  type: "object",
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          last: { type: "integer" },
          speaker: { type: "string", enum: SPEAKERS },
        },
        required: ["last", "speaker"],
      },
    },
  },
  required: ["lines"],
} as const;

export const GROUPING_PROMPT = `You read part of a police traffic stop transcript. It is cut into numbered pieces at short pauses, so one sentence can span several pieces.
Group neighbouring pieces into lines. A line is what one person said in one go: one sentence or a few. Start a new line when the speaker changes.
For each line, in order, give the number of its last piece and who spoke: "officer", "user" (the driver) or "unattributed".
Use "unattributed" unless the words make the speaker clear. Never guess.
Every piece belongs to exactly one line. The last line ends at the last piece.
Answer in JSON.`;

export function buildGroupingMessages(
  pieces: Piece[],
): { role: "system" | "user"; content: string }[] {
  const numbered = pieces
    .map(
      (piece, i) =>
        `[${i}] (${clock(startOf(piece))}) ${joinWords(piece.words)}`,
    )
    .join("\n");
  return [
    { role: "system", content: GROUPING_PROMPT },
    { role: "user", content: `PIECES:\n${numbered}` },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the model's lines cover pieces 0..count-1 once, in order. Throws otherwise. */
export function interpretGrouping(value: unknown, count: number): Group[] {
  if (!isRecord(value) || !Array.isArray(value.lines)) {
    throw new Error("grouping has no lines list");
  }
  const groups: Group[] = [];
  let first = 0;
  for (const line of value.lines) {
    if (!isRecord(line)) throw new Error("grouping line is not an object");
    const { last, speaker } = line;
    if (typeof last !== "number" || !Number.isInteger(last)) {
      throw new Error("grouping line has no integer last");
    }
    if (last < first || last >= count) {
      throw new Error(
        `grouping line ends at ${last}, expected ${first}..${count - 1}`,
      );
    }
    const known = SPEAKERS.find((s) => s === speaker);
    if (known === undefined)
      throw new Error("grouping line has an unknown speaker");
    groups.push({ first, last, speaker: known });
    first = last + 1;
  }
  if (first !== count) {
    throw new Error(`grouping covers ${first} of ${count} pieces`);
  }
  return groups;
}

/** One LLM call in JSON mode for one batch. Throws on any failure; the Workflow step retries it. */
export async function groupPieces(
  run: RunModel,
  model: string,
  pieces: Piece[],
): Promise<Group[]> {
  const output = await run(model, {
    messages: buildGroupingMessages(pieces),
    response_format: { type: "json_schema", json_schema: GROUPING_SCHEMA },
    max_tokens: 2048,
    temperature: 0,
  });
  if (!isRecord(output)) throw new Error("grouping output is not an object");
  const response = output.response;
  return interpretGrouping(
    typeof response === "string" ? JSON.parse(response) : response,
    pieces.length,
  );
}
