import { toHex } from "../lib/hex";
import type { CorpusSection } from "./types";

/*
 * How corpus sections are stored in the Vectorize index. Only IDs and two metadata fields go
 * there; the section text stays in the bundled corpus. Pure and free of Workers types, so the
 * indexing script (Node) uses it too.
 */

/** Output size of the embedding model (bge-base-en-v1.5); the index was created with it. */
export const EMBED_DIMENSIONS = 768;

/** Vectorize's limit for a vector ID. */
const MAX_ID_BYTES = 64;

/** `us-ny-nyc:consent-search`. One index holds every jurisdiction. */
export function vectorId(jurisdiction: string, sectionId: string): string {
  const id = `${jurisdiction}:${sectionId}`;
  if (new TextEncoder().encode(id).byteLength > MAX_ID_BYTES) {
    throw new Error(`vector ID ${id} is longer than ${MAX_ID_BYTES} bytes`);
  }
  return id;
}

/** The section ID inside a vector ID of `jurisdiction`, or null for another jurisdiction. */
export function sectionIdOf(id: string, jurisdiction: string): string | null {
  const prefix = `${jurisdiction}:`;
  return id.startsWith(prefix) ? id.slice(prefix.length) : null;
}

/** What gets embedded: the title and text for meaning, the tags for the phrasings people use. */
export function embedText(section: CorpusSection): string {
  return `${section.title}\n${section.text}\nPhrases: ${section.tags.join(", ")}`;
}

/** Changes when the text or the model changes, so the script re-embeds only what changed. */
export async function contentHash(
  model: string,
  text: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(`${model}\n${text}`);
  const hex = toHex(await crypto.subtle.digest("SHA-256", bytes));
  // 96 bits are plenty to notice a change.
  return hex.slice(0, 24);
}

export interface IndexedVector {
  id: string;
  /** The stored `hash` metadata; null when it is missing. */
  hash: string | null;
}

export interface IndexChanges {
  /** IDs to embed and upsert: new, or changed since they were indexed. */
  upsert: string[];
  /** IDs in the index that no corpus has any more. */
  remove: string[];
}

/** Compares the corpus (every jurisdiction) with what the index holds. */
export function planIndexChanges(
  wanted: IndexedVector[],
  stored: IndexedVector[],
): IndexChanges {
  const storedHash = new Map(stored.map((v) => [v.id, v.hash]));
  const wantedIds = new Set(wanted.map((v) => v.id));
  return {
    upsert: wanted
      .filter((v) => storedHash.get(v.id) !== v.hash)
      .map((v) => v.id),
    remove: stored.filter((v) => !wantedIds.has(v.id)).map((v) => v.id),
  };
}
