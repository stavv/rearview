import type { ParseResult, ServerMessage } from "@rearview/shared";
import { parseCitation } from "./citation";
import { fail, isNonNegativeInteger, isRecord, oneOf } from "./guards";
import { DEGRADED_REASONS, ENCOUNTER_STATUSES } from "./values";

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
