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

/** A line Rearview spoke into the earbud. It has no audio of its own. */
export interface CoachingLine {
  /** Milliseconds from the start of the encounter: the end of the turn it answered. */
  tMs: number;
  text: string;
  citation: Citation | null;
}

/**
 * One line of the conversation: what one person said, as the summary grouped it. The text is
 * always the transcribed words themselves; the LLM only decides where lines start and who spoke.
 */
export interface SummaryLine {
  /** Milliseconds from the start of the encounter. */
  startMs: number;
  endMs: number;
  speaker: Speaker;
  text: string;
}

/** One stored audio window, for playback. Windows that never reached the server are missing. */
export interface AudioWindowRef {
  seq: number;
  startMs: number;
  endMs: number;
}

export type OverviewKind = "question" | "answer" | "issue";

/** One Overview card: a question, an answer or a possible issue, pointing at a conversation line. */
export interface OverviewItem {
  kind: OverviewKind;
  text: string;
  /** Start of the conversation line it refers to. */
  tMs: number;
}

/** The summary for a lawyer. A new revision replaces the old one when late audio arrives. */
export interface EncounterSummary {
  encounterId: string;
  revision: number;
  /** True when the encounter was `interrupted` (the summary covers only what reached the server). */
  partial: boolean;
  /** The conversation, in time order. */
  timeline: SummaryLine[];
  /** What Rearview told the user, oldest first, to interleave with the timeline by time. */
  coaching: CoachingLine[];
  /** Stored audio windows in time order. */
  audio: AudioWindowRef[];
  /**
   * False when the LLM couldn't write the overview (it is then empty).
   * The timeline and the audio are complete either way.
   */
  written: boolean;
  /** Questions, answers and possible issues in time order. */
  overview: OverviewItem[];
}

/** One row of the Stops screen. */
export interface StopListItem {
  encounterId: string;
  /** ISO 8601. */
  startedAt: string;
  status: EncounterStatus;
  summaryReady: boolean;
}
