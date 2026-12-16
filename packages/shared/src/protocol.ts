import type { Citation, EncounterStatus, StopListItem } from "./domain";

/*
 * The WebSocket protocol between the client and the EncounterSession Durable Object.
 * Audio travels as binary frames (see encodeAudioFrame); everything else is JSON text.
 */

// ---------- Client → server ----------

/** Metadata of one audio window. The WAV bytes follow it in the same binary frame. */
export interface AudioWindowHeader {
  type: "audio";
  /** Window number within the encounter, starting at 0. */
  seq: number;
  /** The window's own range in ms from encounter start; windows don't overlap. */
  tStartMs: number;
  tEndMs: number;
}

/** The user confirmed Stop. */
export interface EndMessage {
  type: "end";
}

export type ClientTextMessage = EndMessage;

// ---------- Server → client ----------

/** The window is stored in R2 and logged; the client may drop it from its buffer. */
export interface AckMessage {
  type: "ack";
  seq: number;
}

/** A 1–2 sentence coaching line to speak into the earbud. */
export interface CoachMessage {
  type: "coach";
  text: string;
  /** Live lines always cite a section; null only in stops from before safe lines were dropped. */
  citation: Citation | null;
}

export type DegradedReason =
  "quota" | "llm_timeout" | "llm_failed" | "stt_failed";

/** Something failed; the client speaks one static safe line. Audio is still being archived. */
export interface DegradedMessage {
  type: "degraded";
  reason: DegradedReason;
}

/** The encounter is closed; the summary is being written. */
export interface EndedMessage {
  type: "ended";
  status: EncounterStatus;
}

export type ServerMessage =
  AckMessage | CoachMessage | DegradedMessage | EndedMessage;

// ---------- HTTP ----------
// Every route needs `Authorization: Bearer <Firebase ID token>`, except the WebSocket,
// which takes a ticket instead. An encounter the user doesn't own answers 404.

export const apiPaths = {
  /** GET: the user's stops (ListStopsResponse). */
  encounters: (): string => "/api/encounters",
  /** DELETE: delete every stop of the user and the list (204). Firebase deletes the account. */
  account: (): string => "/api/account",
  /**
   * POST: create the encounter, or get a fresh ticket for one the user already owns
   * (used on every reconnect). Answers CreateEncounterResponse.
   * DELETE: delete the stop, its audio and summary for good (204; 409 while still recording).
   */
  encounter: (encounterId: string): string => `/api/encounters/${encounterId}`,
  /** GET with `?ticket=`: WebSocket upgrade. */
  socket: (encounterId: string): string => `/api/encounters/${encounterId}/ws`,
  /** GET: the latest EncounterSummary, or 404 while none is ready. */
  summary: (encounterId: string): string =>
    `/api/encounters/${encounterId}/summary`,
  /** GET: one stored audio window as audio/wav. */
  audio: (encounterId: string, seq: number): string =>
    `/api/encounters/${encounterId}/audio/${seq}`,
  /** PUT a WAV body: this stop's copy of the voice signature (204). Deleted with the stop. */
  signature: (encounterId: string): string =>
    `/api/encounters/${encounterId}/signature`,
  /** POST a WAV body: checks a voice signature recording (SignatureCheckResponse). Stores nothing. */
  signatureCheck: (): string => "/api/signature/check",
};

/** Response of `POST /api/encounters/{id}`: a single-use ticket for opening the WebSocket. */
export interface CreateEncounterResponse {
  ticket: string;
}

/** Response of `GET /api/encounters`, newest first. */
export interface ListStopsResponse {
  stops: StopListItem[];
}

/** Query parameter carrying the ticket on `GET /api/encounters/{id}/ws`. */
export const TICKET_PARAM = "ticket";

// ---------- Parsing (untrusted input) ----------

export type ParseResult<T> =
  { ok: true; value: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseJson(text: string): ParseResult<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: "not valid JSON" };
  }
}

export function parseClientTextMessage(
  text: string,
): ParseResult<ClientTextMessage> {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  const value = parsed.value;
  if (!isRecord(value)) return { ok: false, error: "message is not an object" };
  if (value.type === "end") return { ok: true, value: { type: "end" } };
  return { ok: false, error: `unknown message type: ${String(value.type)}` };
}

function parseAudioHeader(value: unknown): ParseResult<AudioWindowHeader> {
  if (!isRecord(value) || value.type !== "audio") {
    return { ok: false, error: "header is not an audio header" };
  }
  const { seq, tStartMs, tEndMs } = value;
  if (!isNonNegativeInteger(seq))
    return { ok: false, error: "seq must be a non-negative integer" };
  if (!isNonNegativeInteger(tStartMs) || !isNonNegativeInteger(tEndMs)) {
    return {
      ok: false,
      error: "tStartMs and tEndMs must be non-negative integers",
    };
  }
  if (tEndMs <= tStartMs)
    return { ok: false, error: "tEndMs must be after tStartMs" };
  return { ok: true, value: { type: "audio", seq, tStartMs, tEndMs } };
}

// ---------- Binary audio frame ----------
// Layout: [u32 big-endian header length][header JSON, UTF-8][WAV bytes]

const HEADER_LENGTH_BYTES = 4;

export interface AudioFrame {
  header: AudioWindowHeader;
  wav: Uint8Array;
}

export function encodeAudioFrame(
  header: AudioWindowHeader,
  wav: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const frame = new Uint8Array(
    HEADER_LENGTH_BYTES + headerBytes.length + wav.length,
  );
  new DataView(frame.buffer).setUint32(0, headerBytes.length, false);
  frame.set(headerBytes, HEADER_LENGTH_BYTES);
  frame.set(wav, HEADER_LENGTH_BYTES + headerBytes.length);
  return frame;
}

export function decodeAudioFrame(
  frame: ArrayBuffer | Uint8Array,
): ParseResult<AudioFrame> {
  const bytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  if (bytes.length < HEADER_LENGTH_BYTES)
    return { ok: false, error: "frame too short" };
  const headerLength = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(0, false);
  const wavStart = HEADER_LENGTH_BYTES + headerLength;
  if (wavStart > bytes.length)
    return { ok: false, error: "header length exceeds frame" };
  if (wavStart === bytes.length)
    return { ok: false, error: "frame has no audio" };

  let headerText: string;
  try {
    headerText = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: false,
    }).decode(bytes.subarray(HEADER_LENGTH_BYTES, wavStart));
  } catch {
    return { ok: false, error: "header is not valid UTF-8" };
  }
  const json = parseJson(headerText);
  if (!json.ok) return json;
  const header = parseAudioHeader(json.value);
  if (!header.ok) return header;
  return {
    ok: true,
    value: { header: header.value, wav: bytes.subarray(wavStart) },
  };
}
