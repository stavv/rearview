import type { CoachingLine, EncounterStatus, Speaker } from "@rearview/shared";
import type { TimedWord } from "../speech/words";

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

/** What the summary Workflow reads. */
export interface EncounterLog {
  status: EncounterStatus;
  rows: LogRow[];
  /** Every transcribed word, in time order. */
  words: TimedWord[];
  coaching: CoachingLine[];
}
