import type { TimedWord } from "../speech/words";
import type { Piece } from "./types";

/*
 * Builds the conversation for the summary from the stored words. Windows are only how audio
 * travels; sentences cross their edges. The code cuts the words into short pieces, the LLM
 * groups neighbouring pieces into lines and names the speaker, and the code builds each line's
 * text from the words, so the model can never change what was said.
 */

/** A pause this long always ends a piece. */
export const PIECE_GAP_MS = 500;

/** A piece never grows past this, so one long run of speech can still be split. */
const PIECE_MAX_WORDS = 30;

/** Pieces per LLM call; a long stop takes several calls. */
export const BATCH_PIECES = 80;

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

export function startOf(piece: Piece): number {
  return piece.words[0]?.startMs ?? 0;
}

export function endOf(piece: Piece): number {
  return piece.words[piece.words.length - 1]?.endMs ?? 0;
}
