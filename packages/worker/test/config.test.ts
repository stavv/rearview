import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  corpusLookupTimeoutMs,
  interruptTimeoutMs,
  isLocalHost,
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
  const local = new URL("http://localhost:5173/api/signature/check");
  const deployed = new URL(
    "https://rearview.example.workers.dev/api/signature/check",
  );

  it("turns the check off only on a local host", () => {
    const off = { ...env, SIGNATURE_CHECK: "off" };
    expect(signatureCheckOn(off, local)).toBe(false);
    expect(signatureCheckOn(off, new URL("http://127.0.0.1:8787/"))).toBe(
      false,
    );
    expect(signatureCheckOn(off, deployed)).toBe(true);
    expect(signatureCheckOn({ ...env, SIGNATURE_CHECK: "on" }, local)).toBe(
      true,
    );
  });

  it("refuses a value other than on or off", () => {
    expect(() =>
      signatureCheckOn({ ...env, SIGNATURE_CHECK: "yes" }, local),
    ).toThrow("SIGNATURE_CHECK");
  });

  it("knows the local hosts", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "app.localhost"]) {
      expect(isLocalHost(host)).toBe(true);
    }
    for (const host of ["rearview.example.workers.dev", "localhost.evil.com"]) {
      expect(isLocalHost(host)).toBe(false);
    }
  });
});
