/** A numeric var; a bad value is a deploy mistake, so it fails loudly. */
function positiveInteger(name: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function interruptTimeoutMs(env: Env): number {
  return positiveInteger("INTERRUPT_TIMEOUT_MS", env.INTERRUPT_TIMEOUT_MS);
}

export function corpusLookupTimeoutMs(env: Env): number {
  return positiveInteger(
    "CORPUS_LOOKUP_TIMEOUT_MS",
    env.CORPUS_LOOKUP_TIMEOUT_MS,
  );
}

/** R2 prefix of all audio of one encounter. */
export function audioPrefix(encounterId: string): string {
  return `encounters/${encounterId}/`;
}

/** R2 key of one stored audio window. */
export function audioKey(encounterId: string, seq: number): string {
  return `${audioPrefix(encounterId)}${seq}.wav`;
}

/** R2 key of the stop's copy of the voice signature. Under the prefix, so it goes with the stop. */
export function signatureKey(encounterId: string): string {
  return `${audioPrefix(encounterId)}signature.wav`;
}

/** Workflow instance ID of one summary revision. */
export function summaryInstanceId(
  encounterId: string,
  revision: number,
): string {
  return `${encounterId}-r${revision}`;
}
