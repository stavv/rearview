import { TICKET_PARAM } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { ApiError, createApi, type FetchLike, socketUrl } from "./api";

interface Call {
  path: string;
  auth: string | null;
  method: string | undefined;
}

function fakeFetch(responses: Response[]): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (path, init) => {
      calls.push({
        path,
        auth: new Headers(init.headers).get("Authorization"),
        method: init.method,
      });
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      return next;
    },
  };
}

const tokens = async (forceRefresh: boolean) =>
  forceRefresh ? "fresh" : "cached";

describe("createApi", () => {
  it("sends the Bearer token and parses the ticket", async () => {
    const { fetch, calls } = fakeFetch([
      Response.json({ ticket: "t1" }, { status: 201 }),
    ]);
    const api = createApi(tokens, fetch);
    await expect(api.createEncounter("e1")).resolves.toEqual({ ticket: "t1" });
    expect(calls).toEqual([
      { path: "/api/encounters/e1", auth: "Bearer cached", method: "POST" },
    ]);
  });

  it("refreshes the token once on 401 and retries", async () => {
    const { fetch, calls } = fakeFetch([
      new Response(null, { status: 401 }),
      Response.json({ stops: [] }),
    ]);
    await expect(createApi(tokens, fetch).listStops()).resolves.toEqual({
      stops: [],
    });
    expect(calls.map((c) => c.auth)).toEqual(["Bearer cached", "Bearer fresh"]);
  });

  it("gives up after a second 401", async () => {
    const { fetch, calls } = fakeFetch([
      new Response(null, { status: 401 }),
      new Response(null, { status: 401 }),
    ]);
    await expect(createApi(tokens, fetch).listStops()).rejects.toEqual(
      new ApiError(401, "HTTP 401"),
    );
    expect(calls).toHaveLength(2);
  });

  it("treats a 404 summary as not ready", async () => {
    const { fetch } = fakeFetch([new Response("nope", { status: 404 })]);
    await expect(createApi(tokens, fetch).getSummary("e1")).resolves.toBeNull();
  });

  it("rejects a malformed body", async () => {
    const { fetch } = fakeFetch([Response.json({ stops: "many" })]);
    await expect(createApi(tokens, fetch).listStops()).rejects.toBeInstanceOf(
      ApiError,
    );
  });
});

describe("deleting", () => {
  it("deletes a stop and the account with DELETE", async () => {
    const { fetch, calls } = fakeFetch([
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
    ]);
    const api = createApi(tokens, fetch);
    await api.deleteStop("e1");
    await api.deleteAccount();
    expect(calls).toEqual([
      { path: "/api/encounters/e1", auth: "Bearer cached", method: "DELETE" },
      { path: "/api/account", auth: "Bearer cached", method: "DELETE" },
    ]);
  });

  it("rejects with the status, so the UI can tell 'still recording' apart", async () => {
    const { fetch } = fakeFetch([
      Response.json({ error: "The stop is still recording" }, { status: 409 }),
      new Response(null, { status: 500 }),
    ]);
    const api = createApi(tokens, fetch);
    await expect(api.deleteStop("e1")).rejects.toEqual(
      new ApiError(409, "HTTP 409"),
    );
    await expect(api.deleteAccount()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("socketUrl", () => {
  it("checks a voice signature and gives a stop its copy", async () => {
    const { fetch, calls } = fakeFetch([
      Response.json({ result: "unclear" }),
      new Response(null, { status: 204 }),
    ]);
    const api = createApi(tokens, fetch);
    const wav = new Uint8Array([1, 2]);
    await expect(api.checkSignature(wav)).resolves.toBe("unclear");
    await api.putSignature("e1", wav);
    expect(calls).toEqual([
      { path: "/api/signature/check", auth: "Bearer cached", method: "POST" },
      {
        path: "/api/encounters/e1/signature",
        auth: "Bearer cached",
        method: "PUT",
      },
    ]);
  });

  it("rejects an unknown check result and a failed check", async () => {
    const { fetch } = fakeFetch([
      Response.json({ result: "maybe" }),
      Response.json({ error: "Speech-to-text failed" }, { status: 502 }),
    ]);
    const api = createApi(tokens, fetch);
    const wav = new Uint8Array([1]);
    await expect(api.checkSignature(wav)).rejects.toBeInstanceOf(ApiError);
    await expect(api.checkSignature(wav)).rejects.toMatchObject({
      status: 502,
    });
  });

  it("uses wss on https and carries only the ticket", () => {
    expect(
      socketUrl("e1", "a b", TICKET_PARAM, "https://rearview.example/#/"),
    ).toBe("wss://rearview.example/api/encounters/e1/ws?ticket=a+b");
    expect(socketUrl("e1", "t", TICKET_PARAM, "http://localhost:5173/")).toBe(
      "ws://localhost:5173/api/encounters/e1/ws?ticket=t",
    );
  });
});
