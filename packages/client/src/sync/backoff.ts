export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  /** 0.2 → the delay varies by ±20%, so many clients don't retry in step. */
  jitter: number;
}

export const RECONNECT_BACKOFF: BackoffOptions = {
  baseMs: 500,
  maxMs: 15_000,
  jitter: 0.2,
};

/** Retrying the stop's copy of the voice signature (a plain PUT, not the socket). */
export const SIGNATURE_UPLOAD_BACKOFF: BackoffOptions = {
  baseMs: 2_000,
  maxMs: 30_000,
  jitter: 0.2,
};

/** Tries before the upload waits for the next connection instead. */
export const SIGNATURE_UPLOAD_ATTEMPTS = 5;

/** Delay before reconnect attempt `attempt` (0-based). `random` returns a value in [0, 1). */
export function backoffDelay(
  attempt: number,
  options: BackoffOptions,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(options.maxMs, options.baseMs * 2 ** attempt);
  const factor = 1 + options.jitter * (2 * random() - 1);
  return Math.round(exponential * factor);
}
