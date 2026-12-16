import { describe, expect, it } from "vitest";
import type { RunModel } from "../../src/ai/run-model";
import { embeddingsOf } from "../../src/corpus/embed";
import {
  keywordFinder,
  type VectorLookupOptions,
  vectorFinder,
} from "../../src/corpus/find-sections";
import {
  contentHash,
  EMBED_DIMENSIONS,
  embedText,
  planIndexChanges,
  sectionIdOf,
  vectorId,
} from "../../src/corpus/vector-index";
import { TEST_CORPUS } from "../fixtures/corpus";

const vector = (): number[] => new Array<number>(EMBED_DIMENSIONS).fill(0.1);
const embedding: RunModel = async (_model, inputs) => {
  const texts = inputs.text;
  return { data: Array.isArray(texts) ? texts.map(() => vector()) : [] };
};
const options: VectorLookupOptions = { topK: 4, minScore: 0.6, timeoutMs: 50 };

type QueryCall = {
  vector: number[];
  options: VectorizeQueryOptions | undefined;
};

function fakeIndex(
  matches: { id: string; score: number }[],
  calls: QueryCall[] = [],
): Pick<VectorizeIndex, "query"> {
  return {
    async query(queryVector, queryOptions) {
      calls.push({ vector: [...queryVector], options: queryOptions });
      return { count: matches.length, matches };
    },
  };
}

describe("vector IDs and hashes", () => {
  it("keys a section by jurisdiction and reads it back", () => {
    expect(vectorId("us-ny-nyc", "frisk")).toBe("us-ny-nyc:frisk");
    expect(sectionIdOf("us-ny-nyc:frisk", "us-ny-nyc")).toBe("frisk");
    expect(sectionIdOf("us-ca-la:frisk", "us-ny-nyc")).toBeNull();
    expect(() => vectorId("x".repeat(60), "section")).toThrow(/64 bytes/);
  });

  it("embeds the title, text and tags", () => {
    const section = TEST_CORPUS.sections[0];
    if (section === undefined) throw new Error("fixture has no sections");
    expect(embedText(section)).toBe(
      "Searching the car\nFixture text about searches.\nPhrases: search, look inside, trunk",
    );
  });

  it("changes the hash with the text or the model", async () => {
    const a = await contentHash("m1", "text");
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(await contentHash("m1", "text")).toBe(a);
    expect(await contentHash("m2", "text")).not.toBe(a);
    expect(await contentHash("m1", "text!")).not.toBe(a);
  });

  it("upserts new and changed sections and removes ones no corpus has", () => {
    expect(
      planIndexChanges(
        [
          { id: "j:same", hash: "1" },
          { id: "j:changed", hash: "2" },
          { id: "j:new", hash: "3" },
        ],
        [
          { id: "j:same", hash: "1" },
          { id: "j:changed", hash: "old" },
          { id: "j:gone", hash: "4" },
        ],
      ),
    ).toEqual({ upsert: ["j:changed", "j:new"], remove: ["j:gone"] });
  });
});

describe("embeddingsOf", () => {
  it("reads one vector per text", () => {
    expect(embeddingsOf({ data: [vector()] }, 1)).toHaveLength(1);
  });

  it.each([
    ["no data", {}],
    ["the wrong count", { data: [vector(), vector()] }],
    ["the wrong size", { data: [[1, 2, 3]] }],
    ["non-numbers", { data: [new Array(EMBED_DIMENSIONS).fill("x")] }],
  ])("rejects %s", (_name, output) => {
    expect(() => embeddingsOf(output, 1)).toThrow();
  });
});

describe("vectorFinder", () => {
  it("returns close sections of the corpus's jurisdiction, best first", async () => {
    const calls: QueryCall[] = [];
    const find = vectorFinder(
      embedding,
      "embed-model",
      fakeIndex(
        [
          { id: "test:documents", score: 0.8 },
          { id: "test:consent-search", score: 0.7 },
          { id: "test:trunk-only", score: 0.5 },
        ],
        calls,
      ),
      options,
    );
    const sections = await find(TEST_CORPUS, "Mind if I take a look?");
    expect(sections.map((s) => s.id)).toEqual(["documents", "consent-search"]);
    expect(calls[0]?.options).toEqual({
      topK: 4,
      filter: { jurisdiction: "test" },
    });
  });

  it("adds keyword matches the vectors missed, up to topK", async () => {
    const find = vectorFinder(
      embedding,
      "m",
      fakeIndex([{ id: "test:documents", score: 0.9 }]),
      { ...options, topK: 2 },
    );
    const sections = await find(TEST_CORPUS, "Can I look inside your trunk?");
    expect(sections.map((s) => s.id)).toEqual(["documents", "consent-search"]);
  });

  it("skips a vector the corpus no longer has", async () => {
    const find = vectorFinder(
      embedding,
      "m",
      fakeIndex([{ id: "test:removed", score: 0.9 }]),
      options,
    );
    expect(await find(TEST_CORPUS, "anything")).toEqual([]);
  });

  it("skips another jurisdiction's vector without calling the index stale", async () => {
    const warnings: unknown[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      const find = vectorFinder(
        embedding,
        "m",
        fakeIndex([
          { id: "other:documents", score: 0.9 },
          { id: "test:removed", score: 0.9 },
        ]),
        options,
      );
      expect(await find(TEST_CORPUS, "anything")).toEqual([]);
    } finally {
      console.warn = warn;
    }
    // Only the stale "test:removed" is reported.
    expect(warnings).toHaveLength(1);
  });

  it("uses the keyword lookup when embedding fails", async () => {
    const find = vectorFinder(
      async () => {
        throw new Error("4006: daily free allocation of 10,000 neurons");
      },
      "m",
      fakeIndex([]),
      options,
    );
    const turn = "Can I look inside your trunk?";
    expect(await find(TEST_CORPUS, turn)).toEqual(
      await keywordFinder(TEST_CORPUS, turn),
    );
  });

  it("uses the keyword lookup when the query is too slow", async () => {
    const find = vectorFinder(
      embedding,
      "m",
      { query: () => new Promise(() => {}) },
      options,
    );
    const ids = (await find(TEST_CORPUS, "Can I search the car?")).map(
      (s) => s.id,
    );
    expect(ids).toEqual(["consent-search"]);
  });
});
