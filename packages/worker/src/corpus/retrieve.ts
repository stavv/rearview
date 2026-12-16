import type { Corpus, CorpusSection } from "./types";

/** Lowercase words of `text`, joined by single spaces and padded, for whole-phrase matching. */
function normalize(text: string): string {
  return ` ${text
    .toLowerCase()
    // STT may write ’ or ‘ for an apostrophe; tags use '.
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9']+/g, " ")
    .trim()} `;
}

/**
 * Plain tag lookup: sections ranked by how many of their tags occur in the turn (whole words),
 * ties in corpus order. Sections with no match are left out. Used next to the Vectorize lookup
 * and alone when it fails (see find-sections.ts).
 */
export function retrieve(
  corpus: Corpus,
  turnText: string,
  limit = 3,
): CorpusSection[] {
  const haystack = normalize(turnText);
  return corpus.sections
    .map((section, order) => ({
      section,
      order,
      hits: section.tags.filter((tag) => haystack.includes(normalize(tag)))
        .length,
    }))
    .filter((match) => match.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.order - b.order)
    .slice(0, limit)
    .map((match) => match.section);
}
