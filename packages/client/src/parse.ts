import type {
  Citation,
  CorpusLevel,
  CreateEncounterResponse,
  DegradedReason,
  EncounterStatus,
  EncounterSummary,
  ListStopsResponse,
  ParseResult,
  ServerMessage,
  Speaker,
  StopListItem,
  SummaryLine,
} from "@rearview/shared";

/*
 * Parsers for everything the server sends. The input is untrusted: it starts as `unknown`
 * and is narrowed field by field. The shared package only parses client → server input.
 */

const ENCOUNTER_STATUSES: readonly EncounterStatus[] = [
  "open",
  "closed",
  "interrupted",
];
const SPEAKERS: readonly Speaker[] = ["user", "officer", "unattributed"];
const LEVELS: readonly CorpusLevel[] = ["federal", "state", "city"];
const DEGRADED_REASONS: readonly DegradedReason[] = [
  "quota",
  "llm_timeout",
  "llm_failed",
  "stt_failed",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return allowed.some((item) => item === value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function fail<T>(error: string): ParseResult<T> {
  return { ok: false, error };
}

function parseCitation(value: unknown): ParseResult<Citation | null> {
  if (value === null) return { ok: true, value: null };
  if (!isRecord(value)) return fail("citation is not an object");
  const { sectionId, level, source } = value;
  if (typeof sectionId !== "string" || typeof source !== "string") {
    return fail("citation needs sectionId and source strings");
  }
  if (!oneOf(level, LEVELS)) return fail("citation has an unknown level");
  return { ok: true, value: { sectionId, level, source } };
}

export function parseServerMessage(text: string): ParseResult<ServerMessage> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail("not valid JSON");
  }
  if (!isRecord(value)) return fail("message is not an object");
  switch (value.type) {
    case "ack":
      if (!isNonNegativeInteger(value.seq)) return fail("ack needs a seq");
      return { ok: true, value: { type: "ack", seq: value.seq } };
    case "coach": {
      if (typeof value.text !== "string" || value.text.trim() === "") {
        return fail("coach needs text");
      }
      const citation = parseCitation(value.citation ?? null);
      if (!citation.ok) return citation;
      return {
        ok: true,
        value: { type: "coach", text: value.text, citation: citation.value },
      };
    }
    case "degraded":
      if (!oneOf(value.reason, DEGRADED_REASONS)) {
        return fail("degraded has an unknown reason");
      }
      return { ok: true, value: { type: "degraded", reason: value.reason } };
    case "ended":
      if (!oneOf(value.status, ENCOUNTER_STATUSES)) {
        return fail("ended has an unknown status");
      }
      return { ok: true, value: { type: "ended", status: value.status } };
    default:
      return fail(`unknown message type: ${String(value.type)}`);
  }
}

export function parseCreateEncounterResponse(
  value: unknown,
): ParseResult<CreateEncounterResponse> {
  if (!isRecord(value) || typeof value.ticket !== "string" || !value.ticket) {
    return fail("response has no ticket");
  }
  return { ok: true, value: { ticket: value.ticket } };
}

function parseStop(value: unknown): ParseResult<StopListItem> {
  if (!isRecord(value)) return fail("stop is not an object");
  const { encounterId, startedAt, status, summaryReady } = value;
  if (typeof encounterId !== "string" || typeof startedAt !== "string") {
    return fail("stop needs encounterId and startedAt");
  }
  if (!oneOf(status, ENCOUNTER_STATUSES)) return fail("stop has bad status");
  if (typeof summaryReady !== "boolean") return fail("stop needs summaryReady");
  return { ok: true, value: { encounterId, startedAt, status, summaryReady } };
}

export function parseListStopsResponse(
  value: unknown,
): ParseResult<ListStopsResponse> {
  if (!isRecord(value) || !Array.isArray(value.stops)) {
    return fail("response has no stops list");
  }
  const stops: StopListItem[] = [];
  for (const item of value.stops) {
    const stop = parseStop(item);
    if (!stop.ok) return stop;
    stops.push(stop.value);
  }
  return { ok: true, value: { stops } };
}

function parseSummaryLine(value: unknown): ParseResult<SummaryLine> {
  if (!isRecord(value)) return fail("timeline line is not an object");
  const { seq, tStartMs, speaker, text } = value;
  if (!isNonNegativeInteger(seq) || !isNonNegativeInteger(tStartMs)) {
    return fail("timeline line needs seq and tStartMs");
  }
  if (!oneOf(speaker, SPEAKERS)) return fail("timeline line has bad speaker");
  if (typeof text !== "string") return fail("timeline line needs text");
  return { ok: true, value: { seq, tStartMs, speaker, text } };
}

export function parseEncounterSummary(
  value: unknown,
): ParseResult<EncounterSummary> {
  if (!isRecord(value)) return fail("summary is not an object");
  const { encounterId, revision, partial, timeline, written } = value;
  const { questionsAsked, answersGiven, possibleIssues } = value;
  if (typeof encounterId !== "string") return fail("summary needs encounterId");
  if (!isNonNegativeInteger(revision)) return fail("summary needs revision");
  if (typeof partial !== "boolean") return fail("summary needs partial");
  if (typeof written !== "boolean") return fail("summary needs written");
  if (!Array.isArray(timeline)) return fail("summary needs a timeline");
  if (
    !isStringArray(questionsAsked) ||
    !isStringArray(answersGiven) ||
    !isStringArray(possibleIssues)
  ) {
    return fail("summary lists must be string arrays");
  }
  const lines: SummaryLine[] = [];
  for (const item of timeline) {
    const line = parseSummaryLine(item);
    if (!line.ok) return line;
    lines.push(line.value);
  }
  return {
    ok: true,
    value: {
      encounterId,
      revision,
      partial,
      timeline: lines,
      written,
      questionsAsked,
      answersGiven,
      possibleIssues,
    },
  };
}
