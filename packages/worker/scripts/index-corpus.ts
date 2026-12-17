import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { getPlatformProxy } from "wrangler";
import { type AiWithGateway, gatewayRun } from "../src/ai/gateway-run";
import { embed } from "../src/corpus/embed";
import { parseCorpus } from "../src/corpus/parse";
import type { CorpusSection } from "../src/corpus/types";
import {
  contentHash,
  embedText,
  type IndexedVector,
  planIndexChanges,
  vectorId,
} from "../src/corpus/vector-index";
import { isRecord } from "../src/lib/guards";

/*
 * Fills the Vectorize index from content/{jurisdiction}/corpus.json, every jurisdiction.
 * Idempotent: only new or changed sections are embedded; vectors of removed sections are
 * deleted. Uses the remote AI and Vectorize bindings through your wrangler login.
 * Run before a deploy that changes the corpus: `npm run index-corpus -w @rearview/worker`.
 */

/** Must match `index_name` of CORPUS_INDEX in wrangler.jsonc. */
const INDEX_NAME = "rearview-corpus";
const CONTENT_DIR = new URL("../../../content/", import.meta.url);
/** Texts per embedding call and vectors per upsert. */
const BATCH = 50;

interface IndexerEnv {
  AI: AiWithGateway;
  AI_GATEWAY_ID: string;
  CORPUS_INDEX: Pick<VectorizeIndexLike, "upsert" | "deleteByIds" | "getByIds">;
  EMBED_MODEL: string;
}

/** The binding calls used here, typed without the Workers types (this runs in Node). */
interface VectorizeIndexLike {
  upsert(
    vectors: {
      id: string;
      values: number[];
      metadata: Record<string, string>;
    }[],
  ): Promise<unknown>;
  deleteByIds(ids: string[]): Promise<unknown>;
  getByIds(ids: string[]): Promise<{ id: string; metadata?: unknown }[]>;
}

interface Entry {
  id: string;
  jurisdiction: string;
  section: CorpusSection;
  text: string;
  hash: string;
}

async function loadEntries(model: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  const folders = await readdir(CONTENT_DIR, { withFileTypes: true });
  for (const folder of folders.filter((f) => f.isDirectory())) {
    const file = new URL(`${folder.name}/corpus.json`, CONTENT_DIR);
    const parsed = parseCorpus(JSON.parse(await readFile(file, "utf8")));
    if (!parsed.ok) throw new Error(`${folder.name}: ${parsed.error}`);
    const { jurisdiction, sections } = parsed.value;
    if (jurisdiction !== folder.name) {
      throw new Error(`${folder.name}/corpus.json says ${jurisdiction}`);
    }
    for (const section of sections) {
      const text = embedText(section);
      entries.push({
        id: vectorId(jurisdiction, section.id),
        jurisdiction,
        section,
        text,
        hash: await contentHash(model, text),
      });
    }
  }
  return entries;
}

/** Every vector ID in the index; the Workers binding can't list, so this asks wrangler. */
async function listIds(): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const args = [
      "wrangler",
      "vectorize",
      "list-vectors",
      INDEX_NAME,
      "--json",
    ];
    if (cursor !== null) args.push("--cursor", cursor);
    const { stdout } = await promisify(execFile)("npx", args, {
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    });
    const page: unknown = JSON.parse(stdout);
    if (!isRecord(page) || !Array.isArray(page.vectors)) {
      throw new Error("list-vectors gave no vectors array");
    }
    for (const vector of page.vectors) {
      if (!isRecord(vector) || typeof vector.id !== "string") {
        throw new Error("list-vectors gave a vector without an id");
      }
      ids.push(vector.id);
    }
    cursor =
      page.isTruncated === true && typeof page.nextCursor === "string"
        ? page.nextCursor
        : null;
  } while (cursor !== null);
  return ids;
}

async function storedVectors(env: IndexerEnv): Promise<IndexedVector[]> {
  const ids = await listIds();
  const stored: IndexedVector[] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    for (const vector of await env.CORPUS_INDEX.getByIds(
      ids.slice(i, i + BATCH),
    )) {
      const hash = isRecord(vector.metadata) ? vector.metadata.hash : undefined;
      stored.push({
        id: vector.id,
        hash: typeof hash === "string" ? hash : null,
      });
    }
  }
  return stored;
}

async function main(): Promise<void> {
  // The generic only names the bindings this script uses; wrangler.jsonc defines them.
  const proxy = await getPlatformProxy<IndexerEnv>({
    configPath: new URL("../wrangler.jsonc", import.meta.url).pathname,
    persist: false,
  });
  try {
    const { env } = proxy;
    const entries = await loadEntries(env.EMBED_MODEL);
    const changes = planIndexChanges(entries, await storedVectors(env));
    const toUpsert = entries.filter((e) => changes.upsert.includes(e.id));
    for (let i = 0; i < toUpsert.length; i += BATCH) {
      const batch = toUpsert.slice(i, i + BATCH);
      const vectors = await embed(
        gatewayRun(env.AI, env.AI_GATEWAY_ID),
        env.EMBED_MODEL,
        batch.map((e) => e.text),
      );
      await env.CORPUS_INDEX.upsert(
        batch.map((entry, j) => {
          const values = vectors[j];
          if (values === undefined)
            throw new Error(`no embedding for ${entry.id}`);
          return {
            id: entry.id,
            values,
            metadata: { jurisdiction: entry.jurisdiction, hash: entry.hash },
          };
        }),
      );
    }
    if (changes.remove.length > 0) {
      await env.CORPUS_INDEX.deleteByIds(changes.remove);
    }
    const unchanged = entries.length - toUpsert.length;
    console.log(
      `${INDEX_NAME}: ${toUpsert.length} embedded and upserted, ${unchanged} unchanged, ${changes.remove.length} removed. Vectorize applies changes in the background; they can take a few minutes to show (check with "wrangler vectorize info").`,
    );
  } finally {
    await proxy.dispose();
  }
}

await main();
