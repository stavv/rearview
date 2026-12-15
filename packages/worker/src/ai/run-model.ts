/** `Ai.run` with a plain model string; its output is treated as untrusted. */
export type RunModel = (
  model: string,
  inputs: Record<string, unknown>,
) => Promise<unknown>;
