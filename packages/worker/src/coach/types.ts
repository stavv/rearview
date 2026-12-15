import type { CoachMessage, Speaker } from "@rearview/shared";
import type { CorpusSection } from "../corpus/types";

export interface PastTurn {
  speaker: Speaker;
  text: string;
}

export interface CoachRequest {
  /** Earlier turns, oldest first, for context and speaker labels. */
  recentTurns: PastTurn[];
  turnText: string;
  /** Corpus sections the lookup found for this turn; possibly none. */
  sections: CorpusSection[];
}

export interface CoachDecision {
  /** Who spoke the turn; `unattributed` when the model can't tell. */
  speaker: Speaker;
  /** What to say into the earbud, or null to stay silent. */
  line: CoachMessage | null;
}

/** The per-turn LLM call. Tests pass a fake. */
export type Coach = (request: CoachRequest) => Promise<CoachDecision>;
