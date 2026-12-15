/** Reads INTERRUPT_TIMEOUT_MS; a bad value is a deploy mistake, so it fails loudly. */
export function interruptTimeoutMs(env: Env): number {
  const value = Number(env.INTERRUPT_TIMEOUT_MS);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `INTERRUPT_TIMEOUT_MS must be a positive integer, got "${env.INTERRUPT_TIMEOUT_MS}"`,
    );
  }
  return value;
}

/** R2 prefix of all audio of one encounter. */
export function audioPrefix(encounterId: string): string {
  return `encounters/${encounterId}/`;
}

/** R2 key of one stored audio window. */
export function audioKey(encounterId: string, seq: number): string {
  return `${audioPrefix(encounterId)}${seq}.wav`;
}

/** Workflow instance ID of one summary revision. */
export function summaryInstanceId(
  encounterId: string,
  revision: number,
): string {
  return `${encounterId}-r${revision}`;
}
