import type { CorpusLevel } from "@rearview/shared";

/** One rule of a jurisdiction's corpus. */
export interface CorpusSection {
  /** Unique within the corpus, e.g. `consent-search`. */
  id: string;
  level: CorpusLevel;
  /** Statute, case or rule name, e.g. `NY VTL § 401`. */
  source: string;
  title: string;
  /** Lowercase words or phrases that select this section for a turn. */
  tags: string[];
  /** What the rule says, in plain words. The only law the LLM may use. */
  text: string;
}

export interface Corpus {
  /** Folder name under `content/`, e.g. `us-ny-nyc`. */
  jurisdiction: string;
  sections: CorpusSection[];
}
