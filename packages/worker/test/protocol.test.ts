import {
  type AudioWindowHeader,
  decodeAudioFrame,
  encodeAudioFrame,
  parseClientTextMessage,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";

const header: AudioWindowHeader = {
  type: "audio",
  seq: 3,
  tStartMs: 15_000,
  tEndMs: 20_100,
};
const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);

function frameWithHeaderText(
  text: string,
  audio: Uint8Array = wav,
): Uint8Array {
  const headerBytes = new TextEncoder().encode(text);
  const frame = new Uint8Array(4 + headerBytes.length + audio.length);
  new DataView(frame.buffer).setUint32(0, headerBytes.length, false);
  frame.set(headerBytes, 4);
  frame.set(audio, 4 + headerBytes.length);
  return frame;
}

describe("audio frames", () => {
  it("round-trips header and WAV bytes", () => {
    const decoded = decodeAudioFrame(encodeAudioFrame(header, wav));
    expect(decoded).toEqual({ ok: true, value: { header, wav } });
  });

  it("accepts an ArrayBuffer, as WebSocket binary messages arrive", () => {
    const frame = encodeAudioFrame(header, wav);
    const decoded = decodeAudioFrame(frame.buffer);
    expect(decoded.ok).toBe(true);
  });

  it("decodes a frame that sits at an offset inside a larger buffer", () => {
    const frame = encodeAudioFrame(header, wav);
    const padded = new Uint8Array(frame.length + 10);
    padded.set(frame, 10);
    expect(decodeAudioFrame(padded.subarray(10))).toEqual({
      ok: true,
      value: { header, wav },
    });
  });

  it.each([
    ["too short", new Uint8Array([0, 0])],
    ["header length past the end", new Uint8Array([0, 0, 0, 200, 1, 2])],
    [
      "no audio after the header",
      frameWithHeaderText(JSON.stringify(header), new Uint8Array()),
    ],
    ["header not JSON", frameWithHeaderText("{nope")],
    [
      "wrong type",
      frameWithHeaderText(JSON.stringify({ ...header, type: "video" })),
    ],
    [
      "negative seq",
      frameWithHeaderText(JSON.stringify({ ...header, seq: -1 })),
    ],
    [
      "fractional time",
      frameWithHeaderText(JSON.stringify({ ...header, tStartMs: 1.5 })),
    ],
    [
      "end before start",
      frameWithHeaderText(JSON.stringify({ ...header, tEndMs: 15_000 })),
    ],
  ])("rejects a frame that is %s", (_name, frame) => {
    expect(decodeAudioFrame(frame).ok).toBe(false);
  });
});

describe("client text messages", () => {
  it("parses end", () => {
    expect(parseClientTextMessage('{"type":"end"}')).toEqual({
      ok: true,
      value: { type: "end" },
    });
  });

  it.each([
    ["invalid JSON", "{"],
    ["an array", "[]"],
    ["an unknown type", '{"type":"pause"}'],
  ])("rejects %s", (_name, text) => {
    expect(parseClientTextMessage(text).ok).toBe(false);
  });
});
