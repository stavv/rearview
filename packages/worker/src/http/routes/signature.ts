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
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) {
    return { response: error("Recording is too long", 413) };
  }
  const parsed = parseWav(bytes);
  if (!parsed.ok) return { response: error(`Bad WAV: ${parsed.error}`, 400) };
  if (durationMs(parsed.value) > SIGNATURE_MAX_MS) {
    return { response: error("Recording is too long", 413) };
  }
  return { bytes, pcm: parsed.value };
}

/**
 * POST: checks that a recording holds the phrase. Stores nothing: the signature stays on the
 * phone. Too short or too quiet is answered without calling speech-to-text. 429 when the
 * daily Workers AI allocation is used up.
 */
export async function checkSignature(
  request: Request,
  speechToText: SpeechToText,
): Promise<Response> {
  const body = await readSignature(request);
  if ("response" in body) return body.response;
  const answer = (result: SignatureCheckResponse["result"]): Response => {
    const response: SignatureCheckResponse = { result };
    return json(response, 200);
  };
  if (isTooQuiet(body.pcm)) return answer("quiet");
  let heard: string;
  try {
    // No initial prompt: giving Whisper the phrase would make it "hear" the phrase.
    heard = joinWords(
      await speechToText({ wav: body.bytes, initialPrompt: null }),
    );
  } catch (cause) {
    console.error("Voice signature check: speech-to-text failed", cause);
    // 429 lets the phone say "try later" instead of blaming the connection.
    return classifyAiError(cause).reason === "quota"
      ? error("Daily AI limit reached", 429)
      : error("Speech-to-text failed", 502);
  }
  return answer(judgePhrase(heard));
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
