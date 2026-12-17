/** A numeric var; a bad value is a deploy mistake, so it fails loudly. */
function positiveInteger(name: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

/** Hosts of `wrangler dev` (directly, or through the Vite proxy, which keeps the Host header). */
export function isLocalHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".localhost")
  );
}

/**
 * SIGNATURE_CHECK: "on" checks voice signatures with speech-to-text and counts the daily limit;
 * "off" accepts any recording that isn't too short or quiet, for trying the signature screen
 * locally without spending checks. Off counts only on a local host: elsewhere it is logged and
 * the check runs, so a stray edit can't let unchecked voices into production summaries.
 * A bad value is a deploy mistake, so it fails loudly.
 */
export function signatureCheckOn(env: Env, url: URL): boolean {
  if (env.SIGNATURE_CHECK === "on") return true;
  if (env.SIGNATURE_CHECK !== "off") {
    throw new Error(
      `SIGNATURE_CHECK must be "on" or "off", got "${env.SIGNATURE_CHECK}"`,
    );
  }
  if (isLocalHost(url.hostname)) return false;
  console.error(
    `SIGNATURE_CHECK is "off" on ${url.hostname}; off works only in local dev, so the check runs`,
  );
  return true;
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
