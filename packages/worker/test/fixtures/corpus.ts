import type { Corpus } from "../../src/corpus/types";

/** Made-up sections for tests only. Not legal content. */
export const TEST_CORPUS: Corpus = {
  jurisdiction: "test",
  sections: [
    {
      id: "consent-search",
      level: "federal",
      source: "Test v. Example (fixture)",
      title: "Searching the car",
      tags: ["search", "look inside", "trunk"],
      text: "Fixture text about searches.",
    },
    {
      id: "documents",
      level: "state",
      source: "Fixture Law § 1",
      title: "License and registration",
      tags: ["license", "registration", "insurance"],
      text: "Fixture text about documents.",
    },
    {
      id: "trunk-only",
      level: "city",
      source: "Fixture Rule 2",
      title: "Trunk",
      tags: ["trunk"],
      text: "Fixture text about trunks.",
    },
  ],
};
