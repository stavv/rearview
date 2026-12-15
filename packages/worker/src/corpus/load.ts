import nyc from "../../../../content/us-ny-nyc/corpus.json";
import { parseCorpus } from "./parse";
import type { Corpus } from "./types";

/** The v1 jurisdiction's corpus, checked once per isolate. A broken file fails loudly. */
export function loadCorpus(): Corpus {
  const parsed = parseCorpus(nyc);
  if (!parsed.ok)
    throw new Error(`content/us-ny-nyc/corpus.json: ${parsed.error}`);
  return parsed.value;
}
