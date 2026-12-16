import { describe, expect, it } from "vitest";
import {
  backoffDelay,
  RECONNECT_BACKOFF,
  SIGNATURE_UPLOAD_ATTEMPTS,
  SIGNATURE_UPLOAD_BACKOFF,
} from "./backoff";

describe("backoffDelay", () => {
  const noJitter = () => 0.5;

  it("doubles from the base delay up to the cap", () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 10].map((attempt) =>
      backoffDelay(attempt, RECONNECT_BACKOFF, noJitter),
    );
    expect(delays).toEqual([
      500, 1000, 2000, 4000, 8000, 15_000, 15_000, 15_000,
    ]);
  });

  it("stays within the jitter range", () => {
    expect(backoffDelay(1, RECONNECT_BACKOFF, () => 0)).toBe(800);
    expect(backoffDelay(1, RECONNECT_BACKOFF, () => 0.999_999)).toBe(1200);
  });
});

describe("signature upload retries", () => {
  it("all happen within the first minute of a stop, even at the slow end of the jitter", () => {
    let total = 0;
    for (let failure = 0; failure < SIGNATURE_UPLOAD_ATTEMPTS - 1; failure++) {
      total += backoffDelay(failure, SIGNATURE_UPLOAD_BACKOFF, () => 0.999_999);
    }
    expect(total).toBeLessThanOrEqual(60_000);
  });
});
