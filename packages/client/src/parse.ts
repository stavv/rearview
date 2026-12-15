import type {
  AudioWindowRef,
  Citation,
  CoachingLine,
  CorpusLevel,
  CreateEncounterResponse,
  DegradedReason,
  EncounterStatus,
  EncounterSummary,
  ListStopsResponse,
  OverviewItem,
  OverviewKind,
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
const OVERVIEW_KINDS: readonly OverviewKind[] = ["question", "answer", "issue"];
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

function parseList<T>(
  value: unknown,
  what: string,
  parseItem: (item: unknown) => ParseResult<T>,
): ParseResult<T[]> {
  if (!Array.isArray(value)) return fail(`summary ${what} is not a list`);
  const items: T[] = [];
  for (const item of value) {
    const parsed = parseItem(item);
    if (!parsed.ok) return parsed;
    items.push(parsed.value);
  }
  return { ok: true, value: items };
}

function parseSummaryLine(value: unknown): ParseResult<SummaryLine> {
  if (!isRecord(value)) return fail("timeline line is not an object");
  const { startMs, endMs, speaker, text } = value;
  if (!isNonNegativeInteger(startMs) || !isNonNegativeInteger(endMs)) {
    return fail("timeline line needs startMs and endMs");
  }
  if (!oneOf(speaker, SPEAKERS)) return fail("timeline line has bad speaker");
  if (typeof text !== "string") return fail("timeline line needs text");
  return { ok: true, value: { startMs, endMs, speaker, text } };
}

function parseCoachingLine(value: unknown): ParseResult<CoachingLine> {
  if (!isRecord(value)) return fail("coaching line is not an object");
  const { tMs, text } = value;
  if (!isNonNegativeInteger(tMs)) return fail("coaching line needs tMs");
  if (typeof text !== "string") return fail("coaching line needs text");
  const citation = parseCitation(value.citation ?? null);
  if (!citation.ok) return citation;
  return { ok: true, value: { tMs, text, citation: citation.value } };
}

function parseAudioWindow(value: unknown): ParseResult<AudioWindowRef> {
  if (!isRecord(value)) return fail("audio window is not an object");
  const { seq, startMs, endMs } = value;
  if (
    !isNonNegativeInteger(seq) ||
    !isNonNegativeInteger(startMs) ||
    !isNonNegativeInteger(endMs)
  ) {
    return fail("audio window needs seq, startMs and endMs");
  }
  return { ok: true, value: { seq, startMs, endMs } };
}

function parseOverviewItem(value: unknown): ParseResult<OverviewItem> {
  if (!isRecord(value)) return fail("overview item is not an object");
  const { kind, text, tMs } = value;
  if (!oneOf(kind, OVERVIEW_KINDS)) return fail("overview item has bad kind");
  if (typeof text !== "string") return fail("overview item needs text");
  if (!isNonNegativeInteger(tMs)) return fail("overview item needs tMs");
  return { ok: true, value: { kind, text, tMs } };
}

export function parseEncounterSummary(
  value: unknown,
): ParseResult<EncounterSummary> {
  if (!isRecord(value)) return fail("summary is not an object");
  const { encounterId, revision, partial, written } = value;
  if (typeof encounterId !== "string") return fail("summary needs encounterId");
  if (!isNonNegativeInteger(revision)) return fail("summary needs revision");
  if (typeof partial !== "boolean") return fail("summary needs partial");
  if (typeof written !== "boolean") return fail("summary needs written");
  const timeline = parseList(value.timeline, "timeline", parseSummaryLine);
  if (!timeline.ok) return timeline;
  const coaching = parseList(value.coaching, "coaching", parseCoachingLine);
  if (!coaching.ok) return coaching;
  const audio = parseList(value.audio, "audio", parseAudioWindow);
  if (!audio.ok) return audio;
  const overview = parseList(value.overview, "overview", parseOverviewItem);
  if (!overview.ok) return overview;
  return {
    ok: true,
    value: {
      encounterId,
      revision,
      partial,
      timeline: timeline.value,
      coaching: coaching.value,
      audio: audio.value,
      written,
      overview: overview.value,
    },
  };
}
