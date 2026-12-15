import { TURN_GAP_MS } from "../speech/turns";
import { endOf, startOf } from "./pieces";
import type { Group, Piece } from "./types";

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
