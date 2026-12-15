import { describe, expect, it } from "vitest";
import {
  concat,
  durationMs,
  encodeWav,
  parseWav,
  tail,
} from "../../src/audio/wav";
import { advanceTurns } from "../../src/speech/turns";
import { wordsFromWhisper } from "../../src/speech/whisper";
import {
  joinWords,
  lastSentence,
  type TimedWord,
  wordsInWindow,
} from "../../src/speech/words";

function word(text: string, startMs: number, endMs: number): TimedWord {
  return { text, startMs, endMs };
}

describe("wordsInWindow", () => {
  const window = { tStartMs: 10_000, tEndMs: 15_000 };

  it("shifts times by the overlap and keeps words by midpoint", () => {
    const words = [
      word("before", 0, 400), // 9.5–9.9 s: in the overlap
      word("edge", 300, 900), // midpoint 10.1 s: kept
      word("middle", 2000, 2500),
      word("cut", 5300, 5800), // midpoint 15.05 s: next window's
    ];
    expect(wordsInWindow(words, 500, window)).toEqual([
      word("edge", 9800, 10_400),
      word("middle", 11_500, 12_000),
    ]);
  });

  it("keeps a word whose midpoint is exactly the window start, not the end", () => {
    expect(wordsInWindow([word("a", 0, 1000)], 500, window)).toHaveLength(1);
    expect(
      wordsInWindow([word("b", 0, 1000)], 0, { tStartMs: 0, tEndMs: 500 }),
    ).toHaveLength(0);
  });
});

describe("text helpers", () => {
  it("joins words with single spaces", () => {
    expect(
      joinWords([{ text: " Hello" }, { text: "  " }, { text: "officer. " }]),
    ).toBe("Hello officer.");
  });

  it("returns the last sentence, bounded", () => {
    expect(lastSentence("Hi there. Where are you going?  ")).toBe(
      "Where are you going?",
    );
    expect(lastSentence("no punctuation yet")).toBe("no punctuation yet");
    expect(lastSentence("x".repeat(300), 10)).toBe("x".repeat(10));
  });
});

describe("advanceTurns", () => {
  it("ends a turn at a pause of at least 1 s and keeps the open one pending", () => {
    const result = advanceTurns(
      [word("license", 0, 500)],
      [
        word("please.", 600, 1000),
        word("Here", 2500, 2800),
        word("you", 2900, 3100),
      ],
      3500,
    );
    expect(result.completed).toEqual([
      [word("license", 0, 500), word("please.", 600, 1000)],
    ]);
    expect(result.pending).toEqual([
      word("Here", 2500, 2800),
      word("you", 2900, 3100),
    ]);
  });

  it("ends the last turn when the window ends in silence", () => {
    const result = advanceTurns([], [word("Okay.", 0, 500)], 1500);
    expect(result).toEqual({
      completed: [[word("Okay.", 0, 500)]],
      pending: [],
    });
  });

  it("closes a pending turn on a silent window", () => {
    const result = advanceTurns([word("Okay.", 4000, 4600)], [], 10_000);
    expect(result).toEqual({
      completed: [[word("Okay.", 4000, 4600)]],
      pending: [],
    });
  });

  it("does nothing with no words", () => {
    expect(advanceTurns([], [], 5000)).toEqual({ completed: [], pending: [] });
  });
});

describe("wordsFromWhisper", () => {
  it("flattens segment words to ms", () => {
    const words = wordsFromWhisper({
      text: "Hello there",
      segments: [
        {
          words: [
            { word: " Hello", start: 0.5, end: 0.9 },
            { word: " there", start: 1, end: 1.25 },
          ],
        },
      ],
    });
    expect(words).toEqual([
      { text: " Hello", startMs: 500, endMs: 900 },
      { text: " there", startMs: 1000, endMs: 1250 },
    ]);
  });

  it("uses a segment's times when it has no words", () => {
    expect(
      wordsFromWhisper({
        text: "Hi",
        segments: [{ text: "Hi", start: 1, end: 2 }],
      }),
    ).toEqual([{ text: "Hi", startMs: 1000, endMs: 2000 }]);
  });

  it("returns nothing for silence and fails on text without timings", () => {
    expect(wordsFromWhisper({ text: "" })).toEqual([]);
    expect(() => wordsFromWhisper({ text: "Hi" })).toThrow(
      /without any timings/,
    );
  });
});

describe("wav", () => {
  const pcm = { data: new Uint8Array(32_000).map((_, i) => i % 256) };

  it("round-trips through encodeWav and parseWav", () => {
    const parsed = parseWav(encodeWav(pcm));
    expect(parsed.ok && parsed.value.data).toEqual(pcm.data);
    expect(durationMs(pcm)).toBe(1000);
  });

  it("skips unknown chunks, including odd-sized ones", () => {
    const wav = encodeWav(pcm);
    const extra = new Uint8Array([
      ...new TextEncoder().encode("LIST"),
      3,
      0,
      0,
      0,
      1,
      2,
      3,
      0,
    ]);
    const withList = new Uint8Array([
      ...wav.subarray(0, 36),
      ...extra,
      ...wav.subarray(36),
    ]);
    const parsed = parseWav(withList);
    expect(parsed.ok && parsed.value.data.length).toBe(32_000);
  });

  it("rejects other formats and broken files", () => {
    const stereo = encodeWav(pcm);
    stereo[22] = 2;
    expect(parseWav(stereo)).toEqual({
      ok: false,
      error: "unsupported format 1/2ch/16000Hz/16bit",
    });
    expect(parseWav(new Uint8Array(8)).ok).toBe(false);
    expect(parseWav(encodeWav(pcm).subarray(0, 100)).ok).toBe(false);
  });

  it("takes a tail and concatenates", () => {
    expect(tail(pcm, 500).data).toEqual(pcm.data.subarray(16_000));
    expect(tail(pcm, 5000).data.length).toBe(32_000);
    expect(concat(tail(pcm, 250), pcm).data.length).toBe(8000 + 32_000);
  });
});

describe("wordsFromWhisper on untrusted output", () => {
  it("rejects output without text and skips malformed words", () => {
    expect(() => wordsFromWhisper(null)).toThrow(/no text/);
    expect(() => wordsFromWhisper({ segments: [] })).toThrow(/no text/);
    expect(
      wordsFromWhisper({
        text: "a b",
        segments: [
          {
            words: [
              { word: "a", start: "0", end: 1 },
              { word: "b", start: 1, end: 2 },
              7,
            ],
          },
        ],
      }),
    ).toEqual([{ text: "b", startMs: 1000, endMs: 2000 }]);
  });
});
