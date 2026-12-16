import type {
  ParseResult,
  SignatureCheck,
  SignatureCheckResponse,
} from "@rearview/shared";
import { fail, isRecord, oneOf } from "./guards";

const SIGNATURE_CHECKS: readonly SignatureCheck[] = [
  "accepted",
  "unclear",
  "quiet",
];

export function parseSignatureCheckResponse(
  value: unknown,
): ParseResult<SignatureCheckResponse> {
  if (!isRecord(value) || !oneOf(value.result, SIGNATURE_CHECKS)) {
    return fail("response has no known result");
  }
  return { ok: true, value: { result: value.result } };
}
