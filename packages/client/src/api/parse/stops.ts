import type {
  CreateEncounterResponse,
  ListStopsResponse,
  ParseResult,
  StopListItem,
} from "@rearview/shared";
import { fail, isRecord, oneOf } from "./guards";
import { ENCOUNTER_STATUSES } from "./values";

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
