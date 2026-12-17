import type { DegradedReason } from "@rearview/shared";

/** A coaching call failed; `reason` is what the client is told. */
export class CoachFailure extends Error {
  constructor(
    readonly reason: Extract<
      DegradedReason,
      "quota" | "llm_timeout" | "llm_failed"
    >,
    message: string,
  ) {
    super(message);
    this.name = "CoachFailure";
  }
}

/**
 * Maps a Workers AI error to what the client is told (codes from the Workers AI errors page).
 * The AI Gateway's spending cap is quota too ("try later"). Its exact wording through the
 * binding isn't documented; the gateway's body says "Spending limit exceeded".
 */
export function classifyAiError(error: unknown): CoachFailure {
  if (error instanceof CoachFailure) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/\b3036\b|neurons|spending limit exceeded/i.test(message))
    return new CoachFailure("quota", message);
  if (/\b300[78]\b|timeout|timed out/i.test(message))
    return new CoachFailure("llm_timeout", message);
  return new CoachFailure("llm_failed", message);
}
