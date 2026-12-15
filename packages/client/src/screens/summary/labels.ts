import type { OverviewKind, Speaker } from "@rearview/shared";

/** The server's text for audio that is stored but wasn't transcribed. */
export const NOT_TRANSCRIBED = "[audio not transcribed]";

export const SPEAKER_LABELS: Record<Speaker, string> = {
  officer: "Officer",
  user: "You",
  unattributed: "Not sure who",
};

export const KIND_LABELS: Record<OverviewKind, string> = {
  question: "Question",
  answer: "Answer",
  issue: "Issue",
};
