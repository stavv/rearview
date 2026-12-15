import type { Citation, CorpusLevel, ParseResult } from "@rearview/shared";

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

const LEVELS: readonly CorpusLevel[] = ["federal", "state", "city"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function parseSection(
  value: unknown,
  index: number,
): ParseResult<CorpusSection> {
  if (!isRecord(value))
    return { ok: false, error: `section ${index} is not an object` };
  const { id, level, source, title, tags, text } = value;
  if (!isNonEmptyString(id))
    return { ok: false, error: `section ${index} has no id` };
  const knownLevel = LEVELS.find((l) => l === level);
  if (knownLevel === undefined)
    return { ok: false, error: `section ${id} has an unknown level` };
  if (
    !isNonEmptyString(source) ||
    !isNonEmptyString(title) ||
    !isNonEmptyString(text)
  ) {
    return { ok: false, error: `section ${id} needs source, title and text` };
  }
  if (
    !Array.isArray(tags) ||
    tags.length === 0 ||
    !tags.every(isNonEmptyString)
  ) {
    return { ok: false, error: `section ${id} needs at least one tag` };
  }
  return {
    ok: true,
    value: {
      id,
      level: knownLevel,
      source,
      title,
      tags: tags.map((t) => t.toLowerCase()),
      text,
    },
  };
}

/** Checks a corpus file (bundled JSON, so still untrusted in shape). */
export function parseCorpus(value: unknown): ParseResult<Corpus> {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.jurisdiction) ||
    !Array.isArray(value.sections)
  ) {
    return {
      ok: false,
      error: "corpus needs a jurisdiction and a sections array",
    };
  }
  const sections: CorpusSection[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of value.sections.entries()) {
    const section = parseSection(raw, index);
    if (!section.ok) return section;
    if (ids.has(section.value.id))
      return { ok: false, error: `duplicate section id ${section.value.id}` };
    ids.add(section.value.id);
    sections.push(section.value);
  }
  return { ok: true, value: { jurisdiction: value.jurisdiction, sections } };
}

/** Lowercase words of `text`, joined by single spaces and padded, for whole-phrase matching. */
function normalize(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9']+/g, " ")
    .trim()} `;
}

/**
 * Plain tag lookup: sections ranked by how many of their tags occur in the turn (whole words),
 * ties in corpus order. Sections with no match are left out. A production system would use
 * Vectorize here; callers only see this function.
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

export function citationOf(section: CorpusSection): Citation {
  return {
    sectionId: section.id,
    level: section.level,
    source: section.source,
  };
}
