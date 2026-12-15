import type { Citation } from "@rearview/shared";
import type { CorpusSection } from "./types";

export function citationOf(section: CorpusSection): Citation {
  return {
    sectionId: section.id,
    level: section.level,
    source: section.source,
  };
}
