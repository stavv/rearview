import type { CorpusLevel, ParseResult } from "@rearview/shared";
import { isNonEmptyString, isRecord } from "../lib/guards";
import type { Corpus, CorpusSection } from "./types";

const LEVELS: readonly CorpusLevel[] = ["federal", "state", "city"];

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
