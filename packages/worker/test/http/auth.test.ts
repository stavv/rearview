import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { bearerToken } from "../../src/http/auth/bearer";
import {
  FIREBASE_CERTS_URL,
  firebaseKeyGetter,
  KeysUnavailable,
  parseMaxAgeSeconds,
} from "../../src/http/auth/firebase-keys";
import { verifyFirebaseIdToken } from "../../src/http/auth/verify-token";
import { TEST_CERT_PEM } from "../fixtures/cert";
import { signToken, testAuth } from "../fixtures/tokens";

describe("verifyFirebaseIdToken", () => {
  it("accepts a valid token and returns the uid", async () => {
    expect(
      await verifyFirebaseIdToken(await signToken("alice"), testAuth),
    ).toEqual({
      ok: true,
      uid: "alice",
    });
  });

  it.each([
    ["wrong audience", { aud: "other-project" }],
    ["wrong issuer", { iss: "https://securetoken.google.com/other-project" }],
    ["expired", { exp: Math.floor(Date.now() / 1000) - 60 }],
    ["issued in the future", { iat: Math.floor(Date.now() / 1000) + 600 }],
    [
      "authenticated in the future",
      { auth_time: Math.floor(Date.now() / 1000) + 600 },
    ],
    ["no auth_time", { auth_time: null }],
    ["empty sub", { sub: "" }],
  ])("rejects a token that is %s", async (_name, overrides) => {
    const result = await verifyFirebaseIdToken(
      await signToken("alice", overrides),
      testAuth,
    );
    expect(result.ok).toBe(false);
  });

  it("rejects a token signed with another algorithm", async () => {
    const token = await new SignJWT({ sub: "alice" })
      .setProtectedHeader({ alg: "HS256", kid: "test-kid" })
      .sign(new Uint8Array(32));
    expect((await verifyFirebaseIdToken(token, testAuth)).ok).toBe(false);
  });

  it("fails closed when the project ID is not configured", async () => {
    const result = await verifyFirebaseIdToken(await signToken("alice"), {
      ...testAuth,
      projectId: "",
    });
    expect(result).toEqual({
      ok: false,
      reason: "FIREBASE_PROJECT_ID is not configured",
      retryable: false,
    });
  });
});

describe("firebaseKeyGetter", () => {
  function fakeFetch(cacheControl: string | null) {
    const calls: string[] = [];
    const fetcher = async (url: string): Promise<Response> => {
      calls.push(url);
      const headers = new Headers();
      if (cacheControl !== null) headers.set("cache-control", cacheControl);
      return Response.json({ "kid-1": TEST_CERT_PEM }, { headers });
    };
    return { calls, fetcher };
  }

  it("fetches Google's certificates and caches them for max-age", async () => {
    let now = 1_000_000;
    const { calls, fetcher } = fakeFetch(
      "public, max-age=100, must-revalidate",
    );
    const getKey = firebaseKeyGetter(fetcher, () => now);
    const token = { payload: "", signature: "" };
    await getKey({ alg: "RS256", kid: "kid-1" }, token);
    await getKey({ alg: "RS256", kid: "kid-1" }, token);
    expect(calls).toEqual([FIREBASE_CERTS_URL]);
    now += 100_001;
    await getKey({ alg: "RS256", kid: "kid-1" }, token);
    expect(calls).toHaveLength(2);
  });

  it("does not cache without a max-age", async () => {
    const { calls, fetcher } = fakeFetch(null);
    const getKey = firebaseKeyGetter(fetcher);
    const token = { payload: "", signature: "" };
    await getKey({ alg: "RS256", kid: "kid-1" }, token);
    await getKey({ alg: "RS256", kid: "kid-1" }, token);
    expect(calls).toHaveLength(2);
  });

  it("rejects an unknown kid and a failed fetch", async () => {
    const token = { payload: "", signature: "" };
    const { fetcher } = fakeFetch("max-age=100");
    await expect(
      firebaseKeyGetter(fetcher)({ alg: "RS256", kid: "nope" }, token),
    ).rejects.toThrow(/Unknown key id/);
    const failing = firebaseKeyGetter(
      async () => new Response("down", { status: 503 }),
    );
    await expect(
      failing({ alg: "RS256", kid: "kid-1" }, token),
    ).rejects.toThrow(/HTTP 503/);
    await expect(
      failing({ alg: "RS256", kid: "kid-1" }, token),
    ).rejects.toBeInstanceOf(KeysUnavailable);
  });

  it("marks a failed key fetch as retryable, and a bad token as not", async () => {
    const offline = firebaseKeyGetter(async () => {
      throw new TypeError("network down");
    });
    const token = await signToken("alice");
    const down = await verifyFirebaseIdToken(token, {
      ...testAuth,
      getKey: offline,
    });
    expect(down).toMatchObject({ ok: false, retryable: true });
    expect(await verifyFirebaseIdToken("not-a-jwt", testAuth)).toMatchObject({
      ok: false,
      retryable: false,
    });
  });
});

describe("header helpers", () => {
  it("parses max-age", () => {
    expect(parseMaxAgeSeconds("public, max-age=19000, must-revalidate")).toBe(
      19000,
    );
    expect(parseMaxAgeSeconds("no-cache")).toBeNull();
    expect(parseMaxAgeSeconds(null)).toBeNull();
  });

  it("reads the bearer token", () => {
    const withToken = new Request("https://x/", {
      headers: { authorization: "Bearer abc.def" },
    });
    expect(bearerToken(withToken)).toBe("abc.def");
    expect(bearerToken(new Request("https://x/"))).toBeNull();
    const basic = new Request("https://x/", {
      headers: { authorization: "Basic abc" },
    });
    expect(bearerToken(basic)).toBeNull();
  });
});
