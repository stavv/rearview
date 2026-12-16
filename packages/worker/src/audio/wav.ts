import type { ParseResult } from "@rearview/shared";

/** The only format the client sends: 16 kHz, mono, 16-bit PCM. */
export const SAMPLE_RATE = 16_000;

const BYTES_PER_SAMPLE = 2;

const BYTES_PER_MS = (SAMPLE_RATE * BYTES_PER_SAMPLE) / 1000;

/** The PCM samples of a WAV file in the client's format. */
export interface Pcm16 {
  data: Uint8Array;
}

function ascii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

/** Reads a RIFF/WAVE file and checks it is 16 kHz mono 16-bit PCM. */
export function parseWav(bytes: Uint8Array): ParseResult<Pcm16> {
  if (
    bytes.length < 12 ||
    ascii(bytes, 0) !== "RIFF" ||
    ascii(bytes, 8) !== "WAVE"
  ) {
    return { ok: false, error: "not a RIFF/WAVE file" };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let formatOk = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > bytes.length)
      return { ok: false, error: `chunk "${id}" runs past the end` };
    if (id === "fmt ") {
      if (size < 16) return { ok: false, error: "fmt chunk too short" };
      const format = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const rate = view.getUint32(body + 4, true);
      const bits = view.getUint16(body + 14, true);
      if (
        format !== 1 ||
        channels !== 1 ||
        rate !== SAMPLE_RATE ||
        bits !== 16
      ) {
        return {
          ok: false,
          error: `unsupported format ${format}/${channels}ch/${rate}Hz/${bits}bit`,
        };
      }
      formatOk = true;
    } else if (id === "data") {
      if (!formatOk) return { ok: false, error: "data chunk before fmt chunk" };
      return { ok: true, value: { data: bytes.subarray(body, body + size) } };
    }
    // Chunks are padded to an even size.
    offset = body + size + (size % 2);
  }
  return { ok: false, error: "no data chunk" };
}

/** The 44-byte header of a WAV file in the client's format with `dataBytes` of samples. */
export function wavHeader(dataBytes: number): Uint8Array {
  const out = new Uint8Array(44);
  const view = new DataView(out.buffer);
  const text = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i++)
      out[offset + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  return out;
}

/** Wraps PCM samples in a 44-byte WAV header. */
export function encodeWav(pcm: Pcm16): Uint8Array {
  const out = new Uint8Array(44 + pcm.data.length);
  out.set(wavHeader(pcm.data.length), 0);
  out.set(pcm.data, 44);
  return out;
}

/** The last `ms` milliseconds of the samples (all of them if shorter). */
export function tail(pcm: Pcm16, ms: number): Pcm16 {
  const bytes = Math.min(pcm.data.length, Math.floor(ms * BYTES_PER_MS) & ~1);
  return { data: pcm.data.subarray(pcm.data.length - bytes) };
}

/** Duration of the samples in ms. */
export function durationMs(pcm: Pcm16): number {
  return pcm.data.length / BYTES_PER_MS;
}

/** `before` followed by `after`, as one buffer. */
export function concat(before: Pcm16, after: Pcm16): Pcm16 {
  const data = new Uint8Array(before.data.length + after.data.length);
  data.set(before.data, 0);
  data.set(after.data, before.data.length);
  return { data };
}
