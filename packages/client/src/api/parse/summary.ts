import type {
  AudioWindowRef,
  CoachingLine,
  EncounterSummary,
  OverviewItem,
  ParseResult,
  SummaryLine,
} from "@rearview/shared";
import { parseCitation } from "./citation";
import {
  fail,
  isNonNegativeInteger,
  isRecord,
  oneOf,
  parseList,
} from "./guards";
import { OVERVIEW_KINDS, SPEAKERS } from "./values";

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
