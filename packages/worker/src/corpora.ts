import nyc from "../../../content/us-ny-nyc/corpus.json";
import { type Corpus, parseCorpus } from "./corpus";

/** The v1 jurisdiction's corpus, checked once per isolate. A broken file fails loudly. */
export function loadCorpus(): Corpus {
  const parsed = parseCorpus(nyc);
  if (!parsed.ok)
    throw new Error(`content/us-ny-nyc/corpus.json: ${parsed.error}`);
  return parsed.value;
}
