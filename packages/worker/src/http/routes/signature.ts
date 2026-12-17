import {
  SIGNATURE_MAX_MS,
  type SignatureCheckResponse,
} from "@rearview/shared";
import { durationMs, type Pcm16, parseWav } from "../../audio/wav";
import { classifyAiError } from "../../coach/errors";
import { isTooQuiet, judgePhrase } from "../../signature/check";
import type { SpeechToText } from "../../speech/whisper";
import { joinWords } from "../../speech/words";
import { error, json, notFound } from "../responses";

/** 16 kHz mono 16-bit audio of the longest allowed recording, plus room for the header. */
const MAX_BODY_BYTES = (SIGNATURE_MAX_MS / 1000) * 32_000 + 1024;

type SignatureBody = { bytes: Uint8Array; pcm: Pcm16 } | { response: Response };

/** Reads a voice signature WAV from the body: 16 kHz mono 16-bit, at most SIGNATURE_MAX_MS. */
async function readSignature(request: Request): Promise<SignatureBody> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return { response: error("Recording is too long", 413) };
  }
  // A chunked upload has no content-length, so stop reading at the limit instead of trusting it.
  const bytes = await readAtMost(request.body, MAX_BODY_BYTES);
  if (bytes === null) return { response: error("Recording is too long", 413) };
  const parsed = parseWav(bytes);
  if (!parsed.ok) return { response: error(`Bad WAV: ${parsed.error}`, 400) };
  if (durationMs(parsed.value) > SIGNATURE_MAX_MS) {
    return { response: error("Recording is too long", 413) };
  }
  return { bytes, pcm: parsed.value };
}

/** The user's daily signature checks (the UserAccount DO in production). */
export interface DailyChecks {
  /** Counts one check for today; false when today's checks are used up. */
  take(): Promise<boolean>;
  /** Returns a check whose speech-to-text call failed, so the user can try again. */
  giveBack(): Promise<void>;
}

/** The whole body, or null as soon as it passes `max` bytes. */
async function readAtMost(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array | null> {
  if (body === null) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * POST: checks that a recording holds the phrase. Stores nothing: the signature stays on the
 * phone. Too short or too quiet is answered without calling speech-to-text. 429 when the
 * user has used today's checks, or the daily Workers AI allocation is used up.
 */
export async function checkSignature(
  request: Request,
  speechToText: SpeechToText,
  checks: DailyChecks,
): Promise<Response> {
  const body = await readSignature(request);
  if ("response" in body) return body.response;
  const answer = (result: SignatureCheckResponse["result"]): Response => {
    const response: SignatureCheckResponse = { result };
    return json(response, 200);
  };
  if (isTooQuiet(body.pcm)) return answer("quiet");
  // Counted only here, where speech-to-text is about to cost quota.
  if (!(await checks.take())) return error("Daily check limit reached", 429);
  let heard: string;
  try {
    // No initial prompt: giving Whisper the phrase would make it "hear" the phrase.
    heard = joinWords(
      await speechToText({ wav: body.bytes, initialPrompt: null }),
    );
  } catch (cause) {
    console.error("Voice signature check: speech-to-text failed", cause);
    // The user didn't get an answer, so the failed call doesn't count against them.
    await checks.giveBack();
    // 429 lets the phone say "try later" instead of blaming the connection.
    return classifyAiError(cause).reason === "quota"
      ? error("Daily AI limit reached", 429)
      : error("Speech-to-text failed", 502);
  }
  return answer(judgePhrase(heard));
}

/**
 * POST with SIGNATURE_CHECK off: accepts any recording that isn't too short or quiet, without
 * speech-to-text or the daily limit.
 */
export async function acceptSignatureUnchecked(
  request: Request,
): Promise<Response> {
  const body = await readSignature(request);
  if ("response" in body) return body.response;
  const response: SignatureCheckResponse = {
    result: isTooQuiet(body.pcm) ? "quiet" : "accepted",
  };
  return json(response, 200);
}

/** PUT: stores this stop's copy of the voice signature, for the summary. */
export async function putSignature(
  env: Env,
  uid: string,
  encounterId: string,
  request: Request,
): Promise<Response> {
  const body = await readSignature(request);
  if ("response" in body) return body.response;
  const saved = await env.ENCOUNTER_SESSION.getByName(
    encounterId,
  ).saveSignature(uid, body.bytes);
  return saved ? new Response(null, { status: 204 }) : notFound();
}
