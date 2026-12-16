import { describe, expect, it } from "vitest";
import { type Pcm16, parseWav } from "../../src/audio/wav";
import {
  type AudioPart,
  dataBytesOf,
  layoutOf,
  partAudio,
  partsOf,
  SIGNATURE_GAP_MS,
  wholeStop,
} from "../../src/speakers/combined-audio";
import { filled } from "../fixtures/audio";

const rows = [
  { seq: 1, tStartMs: 5000, tEndMs: 10_000 },
  { seq: 0, tStartMs: 0, tEndMs: 5000 },
  // Window 2 (10–15 s) never arrived.
  { seq: 3, tStartMs: 15_000, tEndMs: 20_000 },
];

async function bytesOf(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The sample value at `ms` into the file's samples. */
function sampleAt(pcm: Pcm16, ms: number): number {
  return new DataView(pcm.data.buffer, pcm.data.byteOffset).getInt16(
    Math.round(ms * 16) * 2,
    true,
  );
}

describe("combined audio for speaker separation", () => {
  it("takes the whole stop in time order, or parts of at most PART_MS", () => {
    expect(wholeStop(rows)).toEqual({
      startMs: 0,
      endMs: 20_000,
      rows: [rows[1], rows[0], rows[2]],
    });
    expect(wholeStop([])).toBeNull();
    expect(partsOf(rows, 10_000)).toEqual([
      { startMs: 0, endMs: 10_000, rows: [rows[1], rows[0]] },
      { startMs: 15_000, endMs: 20_000, rows: [rows[2]] },
    ]);
  });

  it("puts the signature first, then each window in its slot, with silence for a missing one", async () => {
    const part = wholeStop(rows);
    if (part === null) throw new Error("no part");
    const signature = filled(2000, 7);
    const windows: Record<number, Pcm16> = {
      0: filled(5000, 100),
      1: filled(5000, 200),
      3: filled(4990, 300), // 10 ms short: padded with silence
    };
    const audio = partAudio(
      part,
      signature,
      async (seq) => windows[seq] ?? null,
    );
    const [file] = await Promise.all([bytesOf(audio.stream), audio.done]);

    expect(file.length).toBe(44 + dataBytesOf(part, signature));
    const parsed = parseWav(file);
    if (!parsed.ok) throw new Error(parsed.error);
    const pcm = parsed.value;
    const offset = layoutOf(signature).stopOffsetMs;
    expect(offset).toBe(2000 + SIGNATURE_GAP_MS);
    expect(sampleAt(pcm, 1000)).toBe(7);
    expect(sampleAt(pcm, 2500)).toBe(0);
    expect(sampleAt(pcm, offset + 1000)).toBe(100);
    expect(sampleAt(pcm, offset + 6000)).toBe(200);
    expect(sampleAt(pcm, offset + 12_000)).toBe(0);
    expect(sampleAt(pcm, offset + 16_000)).toBe(300);
    expect(sampleAt(pcm, offset + 19_995)).toBe(0);
  });

  it("starts with the stop when there is no signature", async () => {
    const part: AudioPart = {
      startMs: 15_000,
      endMs: 20_000,
      rows: [rows[2] ?? { seq: 3, tStartMs: 15_000, tEndMs: 20_000 }],
    };
    expect(layoutOf(null)).toEqual({ signatureCutMs: 0, stopOffsetMs: 0 });
    const audio = partAudio(part, null, async () => filled(5000, 9));
    const [file] = await Promise.all([bytesOf(audio.stream), audio.done]);
    const parsed = parseWav(file);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.data.length).toBe(5000 * 32);
    expect(sampleAt(parsed.value, 0)).toBe(9);
  });

  it("fails the stream when a window can't be read", async () => {
    const part = wholeStop(rows);
    if (part === null) throw new Error("no part");
    const audio = partAudio(part, null, async () => {
      throw new Error("R2 down");
    });
    await expect(
      Promise.all([bytesOf(audio.stream), audio.done]),
    ).rejects.toThrow();
  });
});
