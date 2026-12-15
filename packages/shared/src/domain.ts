/** Lifecycle of one encounter (a stop). `interrupted` is not final: late windows are still stored. */
export type EncounterStatus = "open" | "closed" | "interrupted";

/** Who spoke a transcript line. `unattributed` is the default and is never replaced by a guess. */
export type Speaker = "user" | "officer" | "unattributed";

/** Where a corpus rule comes from. */
export type CorpusLevel = "federal" | "state" | "city";

export interface Citation {
  /** Corpus section ID, e.g. `us-ny-nyc/consent-search`. */
  sectionId: string;
  level: CorpusLevel;
  /** Human-readable source, e.g. a statute or case name. */
  source: string;
}

/** One line of the written summary, pointing back to the audio window it came from. */
export interface SummaryLine {
  seq: number;
  /** Milliseconds from the start of the encounter. */
  tStartMs: number;
  speaker: Speaker;
  text: string;
}

/** The written summary for a lawyer. A new revision replaces the old one when late audio arrives. */
export interface EncounterSummary {
  encounterId: string;
  revision: number;
  /** True when the encounter was `interrupted` (the summary covers only what reached the server). */
  partial: boolean;
  timeline: SummaryLine[];
  /**
   * False when the LLM couldn't write the lists below (they are then empty).
   * The timeline and the audio are complete either way.
   */
  written: boolean;
  questionsAsked: string[];
  answersGiven: string[];
  possibleIssues: string[];
}

/** One row of the Stops screen. */
export interface StopListItem {
  encounterId: string;
  /** ISO 8601. */
  startedAt: string;
  status: EncounterStatus;
  summaryReady: boolean;
}
