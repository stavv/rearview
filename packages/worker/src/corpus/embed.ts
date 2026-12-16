import type { RunModel } from "../ai/run-model";
import { isRecord } from "../lib/guards";
import { EMBED_DIMENSIONS } from "./vector-index";

/** One vector per text, in order. `bge-base-en-v1.5` takes at most 512 tokens per text. */
export async function embed(
  run: RunModel,
  model: string,
  texts: string[],
): Promise<number[][]> {
  return embeddingsOf(await run(model, { text: texts }), texts.length);
}

/** Reads `data: number[][]`; anything else, or the wrong count or size, is an error. */
export function embeddingsOf(output: unknown, count: number): number[][] {
  const data = isRecord(output) ? output.data : undefined;
  if (!Array.isArray(data) || data.length !== count) {
    throw new Error(`embedding output has no data for ${count} texts`);
  }
  return data.map((vector: unknown, i) => {
    if (
      !Array.isArray(vector) ||
      vector.length !== EMBED_DIMENSIONS ||
      !vector.every((x: unknown) => typeof x === "number")
    ) {
      throw new Error(`embedding ${i} is not ${EMBED_DIMENSIONS} numbers`);
    }
    return vector;
  });
}
