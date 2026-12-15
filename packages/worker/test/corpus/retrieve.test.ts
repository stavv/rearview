import { describe, expect, it } from "vitest";
import { retrieve } from "../../src/corpus/retrieve";
import type { Corpus } from "../../src/corpus/types";

const corpus: Corpus = {
  jurisdiction: "test",
  sections: [
    {
      id: "arrest",
      level: "federal",
      source: "Test v. Case",
      title: "Arrest",
      tags: ["you're under arrest"],
      text: "Test text.",
    },
  ],
};

describe("retrieve", () => {
  it("matches a tag with an apostrophe whatever apostrophe STT used", () => {
    for (const turn of [
      "You're under arrest.",
      "You’re under arrest.",
      "You‘re under arrest.",
    ]) {
      expect(retrieve(corpus, turn).map((s) => s.id)).toEqual(["arrest"]);
    }
  });

  it("matches whole words only", () => {
    expect(retrieve(corpus, "Your under arrest")).toEqual([]);
  });
});
