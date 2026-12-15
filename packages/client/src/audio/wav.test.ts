import { describe, expect, it } from "vitest";
import { encodeWav, toInt16 } from "./wav";

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

describe("encodeWav", () => {
  it("writes a 44-byte PCM header for 16 kHz mono 16-bit", () => {
    const wav = encodeWav(new Float32Array(160), 16_000);
    const view = new DataView(wav.buffer);
    expect(wav.length).toBe(44 + 320);
    expect(ascii(wav, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 320);
    expect(ascii(wav, 8, 4)).toBe("WAVE");
    expect(ascii(wav, 12, 4)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(320);
  });

  it("writes samples little-endian after the header", () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]), 16_000);
    const view = new DataView(wav.buffer);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(32_767);
    expect(view.getInt16(48, true)).toBe(-32_768);
    expect(view.getInt16(50, true)).toBe(16_384);
  });

  it("encodes an empty window as a header-only file", () => {
    expect(encodeWav(new Float32Array(0), 16_000).length).toBe(44);
  });
});

describe("toInt16", () => {
  it("clips values outside [-1, 1]", () => {
    expect(toInt16(2)).toBe(32_767);
    expect(toInt16(-3)).toBe(-32_768);
  });
});
