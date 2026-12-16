import type { RunModel } from "../ai/run-model";
import { embed } from "./embed";
import { retrieve } from "./retrieve";
import type { Corpus, CorpusSection } from "./types";
import { sectionIdOf } from "./vector-index";

/** Finds the corpus sections that may answer a turn. Never throws. */
export type SectionFinder = (
  corpus: Corpus,
  turnText: string,
) => Promise<CorpusSection[]>;

export interface VectorLookupOptions {
  /** Most sections handed to the LLM, from both lookups together. */
  topK: number;
  /** Cosine similarity below this is "not about this turn". */
  minScore: number;
  /** A slower lookup is abandoned for the keyword lookup: the coaching line can't wait. */
  timeoutMs: number;
}

/** The timeout comes from config (CORPUS_LOOKUP_TIMEOUT_MS). minScore is a first guess. */
export const VECTOR_LOOKUP: Omit<VectorLookupOptions, "timeoutMs"> = {
  topK: 4,
  minScore: 0.6,
};

/** The plain tag lookup: no network, so tests and the fallback use it. */
export const keywordFinder: SectionFinder = async (corpus, turnText) =>
  retrieve(corpus, turnText);

/**
 * Sections closest in meaning to the turn: embeds it, then asks Vectorize for the nearest
 * sections of the corpus's jurisdiction. Keyword matches it missed are added after them, so a
 * curated tag is never lost (and an empty or stale index still finds them). If the embedding
 * or the query fails or is slow, it logs that and uses the keyword lookup alone.
 */
export function vectorFinder(
  run: RunModel,
  model: string,
  index: Pick<VectorizeIndex, "query">,
  options: VectorLookupOptions,
): SectionFinder {
  const lookup = async (
    corpus: Corpus,
    turnText: string,
  ): Promise<CorpusSection[]> => {
    const [vector] = await embed(run, model, [turnText]);
    if (vector === undefined) throw new Error("no embedding for the turn");
    const { matches } = await index.query(vector, {
      topK: options.topK,
      filter: { jurisdiction: corpus.jurisdiction },
    });
    const sections: CorpusSection[] = [];
    for (const match of matches) {
      if (match.score < options.minScore) continue;
      const id = sectionIdOf(match.id, corpus.jurisdiction);
      // Another jurisdiction's vector (the query filter should prevent it): not a stale index.
      if (id === null) continue;
      const section = corpus.sections.find((s) => s.id === id);
      if (section === undefined) {
        // The index is older than the corpus: re-run the indexing script.
        console.warn(`Vector ${match.id} is not in the corpus`);
        continue;
      }
      sections.push(section);
    }
    return sections;
  };

  return async (corpus, turnText) => {
    let timer: number | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("vector lookup timed out")),
        options.timeoutMs,
      );
    });
    try {
      // A timed-out lookup is not cancelled. Its embedding call (a few Neurons) has usually run
      // by then, since the slow part is the Vectorize query, so it is spent either way.
      const byMeaning = await Promise.race([lookup(corpus, turnText), timeout]);
      const byKeyword = retrieve(corpus, turnText, options.topK).filter(
        (section) => !byMeaning.includes(section),
      );
      return [...byMeaning, ...byKeyword].slice(0, options.topK);
    } catch (error) {
      console.error("Vector lookup failed; using the keyword lookup", error);
      return retrieve(corpus, turnText);
    } finally {
      clearTimeout(timer);
    }
  };
}
