import type { Citation, ParseResult } from "@rearview/shared";
import { fail, isRecord, oneOf } from "./guards";
import { LEVELS } from "./values";

export function parseCitation(value: unknown): ParseResult<Citation | null> {
  if (value === null) return { ok: true, value: null };
  if (!isRecord(value)) return fail("citation is not an object");
  const { sectionId, level, source } = value;
  if (typeof sectionId !== "string" || typeof source !== "string") {
    return fail("citation needs sectionId and source strings");
  }
  if (!oneOf(level, LEVELS)) return fail("citation has an unknown level");
  return { ok: true, value: { sectionId, level, source } };
}
