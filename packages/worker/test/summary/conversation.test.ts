import { describe, expect, it } from "vitest";
import type { TimedWord } from "../../src/speech/words";
import { fallbackGroups } from "../../src/summary/fallback";
import { groupPieces, interpretGrouping } from "../../src/summary/grouping";
import {
  buildGroupingMessages,
  GROUPING_SCHEMA,
} from "../../src/summary/grouping-prompt";
import { linesOf } from "../../src/summary/lines";
import { BATCH_PIECES, batchesOf, piecesOf } from "../../src/summary/pieces";
import { NOT_TRANSCRIBED, type Piece } from "../../src/summary/types";

/** Words from `[text, startMs]` pairs, each 300 ms long. */
function words(...spec: [string, number][]): TimedWord[] {
  return spec.map(([text, startMs]) => ({
    text,
    startMs,
    endMs: startMs + 300,
  }));
}

function texts(pieces: Piece[]): string[] {
  return pieces.map((piece) => piece.words.map((w) => w.text).join(" "));
}

describe("piecesOf", () => {
  it("cuts at pauses and after sentence ends, across window edges", () => {
    const pieces = piecesOf(
      words(
        ["Can", 4000],
        ["I", 4350],
        ["see", 4700],
        // The window edge at 5000 ms is not a cut: no pause, no sentence end.
        ["your", 5050],
        ["license?", 5400],
        ["Sure,", 5750],
        ["one", 6600],
        ["second.", 6950],
      ),
    );
    expect(texts(pieces)).toEqual([
      "Can I see your license?",
      "Sure,",
      "one second.",
    ]);
  });

  it("splits a long run of speech so a piece stays short", () => {
    const many = Array.from({ length: 70 }, (_, i): [string, number] => [
      "word",
      i * 320,
    ]);
    expect(piecesOf(words(...many)).map((p) => p.words.length)).toEqual([
      30, 30, 10,
    ]);
  });

  it("batches pieces for the LLM", () => {
    const pieces = Array.from({ length: BATCH_PIECES + 5 }, (_, i) => ({
      words: words(["a.", i * 1000]),
    }));
    expect(batchesOf(pieces).map((b) => b.length)).toEqual([BATCH_PIECES, 5]);
    expect(batchesOf([])).toEqual([]);
  });
});

describe("grouping", () => {
  const pieces = piecesOf(
    words(
      ["License", 0],
      ["please.", 350],
      ["Here", 3000],
      ["you", 3350],
      ["go.", 3700],
      ["Thanks.", 4100],
    ),
  );

  it("numbers the pieces with their times", () => {
    const [, user] = buildGroupingMessages(pieces);
    expect(user?.content).toBe(
      "PIECES:\n[0] (0:00) License please.\n[1] (0:03) Here you go.\n[2] (0:04) Thanks.",
    );
  });

  it("accepts lines that cover every piece once, in order", () => {
    expect(
      interpretGrouping(
        {
          lines: [
            { last: 0, speaker: "officer" },
            { last: 2, speaker: "unattributed" },
          ],
        },
        3,
      ),
    ).toEqual([
      { first: 0, last: 0, speaker: "officer" },
      { first: 1, last: 2, speaker: "unattributed" },
    ]);
  });

  it("rejects gaps, overlaps, unknown speakers and a short cover", () => {
    const bad = [
      { lines: [{ last: 2, speaker: "driver" }] },
      { lines: [{ last: 1, speaker: "user" }] },
      {
        lines: [
          { last: 1, speaker: "user" },
          { last: 0, speaker: "user" },
        ],
      },
      { lines: [{ last: 3, speaker: "user" }] },
      { lines: [{ last: "2", speaker: "user" }] },
      { lines: "none" },
      null,
    ];
    for (const value of bad) {
      expect(() => interpretGrouping(value, 3)).toThrow();
    }
  });

  it("falls back to lines split at pauses, naming nobody", () => {
    expect(fallbackGroups(pieces)).toEqual([
      { first: 0, last: 0, speaker: "unattributed" },
      { first: 1, last: 2, speaker: "unattributed" },
    ]);
  });

  it("builds line text from the words and adds untranscribed windows by time", () => {
    const lines = linesOf(
      [
        {
          pieces,
          groups: [
            { first: 0, last: 0, speaker: "officer" },
            { first: 1, last: 2, speaker: "user" },
          ],
        },
      ],
      [
        {
          seq: 0,
          tStartMs: 0,
          tEndMs: 5000,
          text: "License please. Here you go. Thanks.",
        },
        { seq: 1, tStartMs: 5000, tEndMs: 10_000, text: "" },
        { seq: 2, tStartMs: 10_000, tEndMs: 15_000, text: null },
      ],
    );
    expect(lines).toEqual([
      { startMs: 0, endMs: 650, speaker: "officer", text: "License please." },
      {
        startMs: 3000,
        endMs: 4400,
        speaker: "user",
        text: "Here you go. Thanks.",
      },
      {
        startMs: 10_000,
        endMs: 15_000,
        speaker: "unattributed",
        text: NOT_TRANSCRIBED,
      },
    ]);
  });

  it("calls the model in JSON mode", async () => {
    const calls: Record<string, unknown>[] = [];
    const groups = await groupPieces(
      async (_model, inputs) => {
        calls.push(inputs);
        return { response: '{"lines":[{"last":2,"speaker":"unattributed"}]}' };
      },
      "m",
      pieces,
    );
    expect(groups).toEqual([{ first: 0, last: 2, speaker: "unattributed" }]);
    expect(calls[0]?.response_format).toMatchObject({ type: "json_schema" });
  });

  it("asks for at least one line, since an empty list is what Llama 3.3 gives otherwise", () => {
    expect(GROUPING_SCHEMA.properties.lines.minItems).toBe(1);
  });
});
