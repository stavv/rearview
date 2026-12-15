import type {
  CorpusLevel,
  DegradedReason,
  EncounterStatus,
  OverviewKind,
  Speaker,
} from "@rearview/shared";

/*
 * Parsers for everything the server sends. The input is untrusted: it starts as `unknown`
 * and is narrowed field by field. The shared package only parses client → server input.
 */

export const ENCOUNTER_STATUSES: readonly EncounterStatus[] = [
  "open",
  "closed",
  "interrupted",
];

export const SPEAKERS: readonly Speaker[] = ["user", "officer", "unattributed"];

export const LEVELS: readonly CorpusLevel[] = ["federal", "state", "city"];

export const OVERVIEW_KINDS: readonly OverviewKind[] = [
  "question",
  "answer",
  "issue",
];

export const DEGRADED_REASONS: readonly DegradedReason[] = [
  "quota",
  "llm_timeout",
  "llm_failed",
  "stt_failed",
];
