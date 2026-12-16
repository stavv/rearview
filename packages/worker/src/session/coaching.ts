import type { CoachMessage, DegradedReason } from "@rearview/shared";
import { classifyAiError } from "../coach/errors";
import type { Coach, CoachDecision, PastTurn } from "../coach/types";
import type { SectionFinder } from "../corpus/find-sections";
import type { Corpus } from "../corpus/types";
import { joinWords, type TimedWord } from "../speech/words";
import { saveCoachingLine } from "./coaching-lines";
import { type EncounterRow, toStatus } from "./encounter-row";
import { labelSpeaker } from "./windows";

/** A turn that ended longer ago than this (in encounter time) gets no coaching: the moment passed. */
export const COACH_MAX_AGE_MS = 20_000;

/** Earlier turns sent to the LLM as context. */
export const RECENT_TURNS = 6;

export interface CoachingDeps {
  coach: Coach;
  corpus: Corpus;
  findSections: SectionFinder;
}

export type CoachingOutcome =
  | { kind: "skipped" }
  | { kind: "failed"; reason: DegradedReason }
  | { kind: "decided"; decision: CoachDecision; recentTurns: PastTurn[] };

/** Asks the LLM about one ended turn. Never throws. */
export async function decideCoaching(
  { coach, corpus, findSections }: CoachingDeps,
  encounter: EncounterRow,
  recentTurns: PastTurn[],
  turn: TimedWord[],
  nowMs: number,
): Promise<CoachingOutcome> {
  const last = turn[turn.length - 1];
  if (last === undefined) return { kind: "skipped" };
  if (toStatus(encounter.status) !== "open") return { kind: "skipped" };
  // Encounter time now, from the server's start time; resent old audio is too late to coach on.
  const elapsedMs = nowMs - Date.parse(encounter.started_at);
  if (elapsedMs - last.endMs > COACH_MAX_AGE_MS) return { kind: "skipped" };

  const text = joinWords(turn);
  let decision: CoachDecision;
  try {
    decision = await coach({
      recentTurns,
      turnText: text,
      sections: await findSections(corpus, text),
    });
  } catch (error) {
    const failure = classifyAiError(error);
    console.error(`Coaching failed (${failure.reason})`, failure.message);
    return { kind: "failed", reason: failure.reason };
  }
  return {
    kind: "decided",
    decision,
    recentTurns: [...recentTurns, { speaker: decision.speaker, text }].slice(
      -RECENT_TURNS,
    ),
  };
}

/** Labels the turn's windows and keeps the coaching line. Returns the line to speak, if any. */
export function recordDecision(
  sql: SqlStorage,
  turn: TimedWord[],
  decision: CoachDecision,
): CoachMessage | null {
  const first = turn[0];
  const last = turn[turn.length - 1];
  if (first === undefined || last === undefined) return null;
  labelSpeaker(sql, decision.speaker, first.startMs, last.endMs);
  if (decision.line !== null) saveCoachingLine(sql, last.endMs, decision.line);
  return decision.line;
}
