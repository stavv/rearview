import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  corpusLookupTimeoutMs,
  interruptTimeoutMs,
  signatureCheckOn,
} from "../src/config";

describe("numeric config", () => {
  it("reads the values from wrangler.jsonc", () => {
    expect(interruptTimeoutMs(env)).toBe(120_000);
    expect(corpusLookupTimeoutMs(env)).toBe(3000);
  });

  it.each(["", "0", "-5", "1.5", "soon"])("refuses %j", (raw) => {
    expect(() =>
      corpusLookupTimeoutMs({ ...env, CORPUS_LOOKUP_TIMEOUT_MS: raw }),
    ).toThrow(/CORPUS_LOOKUP_TIMEOUT_MS must be a positive integer/);
  });
});

describe("signatureCheckOn", () => {
  it("reads on and off, and refuses anything else", () => {
    expect(signatureCheckOn({ ...env, SIGNATURE_CHECK: "on" })).toBe(true);
    expect(signatureCheckOn({ ...env, SIGNATURE_CHECK: "off" })).toBe(false);
    expect(() => signatureCheckOn({ ...env, SIGNATURE_CHECK: "yes" })).toThrow(
      "SIGNATURE_CHECK",
    );
  });
});
