import { env, runInDurableObject } from "cloudflare:test";
import type {
  CreateEncounterResponse,
  EncounterSummary,
  ListStopsResponse,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { audioKey } from "../../src/config";
import { firebaseKeyGetter } from "../../src/http/auth/firebase-keys";
import { handleRequest } from "../../src/http/router";
import { CLOSE_REPLACED } from "../../src/session/socket";
import { signToken, testAuth } from "../fixtures/tokens";

const ORIGIN = "https://rearview.test";

function newId(): string {
  return crypto.randomUUID();
}

async function post(
  encounterId: string,
  uid: string | null,
): Promise<Response> {
  const headers = new Headers();
  if (uid !== null)
    headers.set("authorization", `Bearer ${await signToken(uid)}`);
  const request = new Request(`${ORIGIN}/api/encounters/${encounterId}`, {
    method: "POST",
    headers,
  });
  return handleRequest(request, env, testAuth);
}

async function ticketFor(encounterId: string, uid: string): Promise<string> {
  const response = await post(encounterId, uid);
  expect(response.ok).toBe(true);
  const body: CreateEncounterResponse = await response.json();
  return body.ticket;
}

function upgrade(encounterId: string, ticket: string): Promise<Response> {
  const request = new Request(
    `${ORIGIN}/api/encounters/${encounterId}/ws?ticket=${ticket}`,
    {
      headers: { upgrade: "websocket" },
    },
  );
  return handleRequest(request, env, testAuth);
}

describe("POST /api/encounters/{id}", () => {
  it("creates the encounter and returns a ticket", async () => {
    const response = await post(newId(), "alice");
    expect(response.status).toBe(201);
    const body: CreateEncounterResponse = await response.json();
    expect(body.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("gives the owner a fresh ticket on reconnect", async () => {
    const id = newId();
    const first = await ticketFor(id, "alice");
    const again = await post(id, "alice");
    expect(again.status).toBe(200);
    const body: CreateEncounterResponse = await again.json();
    expect(body.ticket).not.toBe(first);
  });

  it("answers a missing page in plain text, not JSON", async () => {
    const response = await handleRequest(
      new Request(`${ORIGIN}/no-such-page.html`),
      env,
      testAuth,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
  });

  it("answers 404 for another user's encounter", async () => {
    const id = newId();
    await ticketFor(id, "alice");
    expect((await post(id, "mallory")).status).toBe(404);
  });

  it("requires a valid token", async () => {
    expect((await post(newId(), null)).status).toBe(401);
    const request = new Request(`${ORIGIN}/api/encounters/${newId()}`, {
      method: "POST",
      headers: { authorization: "Bearer not-a-jwt" },
    });
    expect((await handleRequest(request, env, testAuth)).status).toBe(401);
  });

  it("answers 503, not 401, when Google's keys can't be loaded", async () => {
    const request = new Request(`${ORIGIN}/api/encounters/${newId()}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await signToken("alice")}` },
    });
    const getKey = firebaseKeyGetter(
      async () => new Response("down", { status: 502 }),
    );
    expect(
      (await handleRequest(request, env, { ...testAuth, getKey })).status,
    ).toBe(503);
  });

  it("answers 503 when Firebase is not configured", async () => {
    const request = new Request(`${ORIGIN}/api/encounters/${newId()}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await signToken("alice")}` },
    });
    expect(
      (await handleRequest(request, env, { ...testAuth, projectId: "" }))
        .status,
    ).toBe(503);
  });

  it("rejects encounter IDs that aren't UUIDs, and other methods", async () => {
    expect((await post("not-a-uuid", "alice")).status).toBe(404);
    const get = new Request(`${ORIGIN}/api/encounters/${newId()}`);
    expect((await handleRequest(get, env, testAuth)).status).toBe(405);
  });
});

describe("GET /api/encounters/{id}/ws", () => {
  it("opens the socket once per ticket", async () => {
    const id = newId();
    const ticket = await ticketFor(id, "alice");
    const opened = await upgrade(id, ticket);
    expect(opened.status).toBe(101);
    opened.webSocket?.accept();
    opened.webSocket?.close();
    expect((await upgrade(id, ticket)).status).toBe(401);
  });

  it("refuses an unknown ticket, a ticket of another encounter and a plain GET", async () => {
    const id = newId();
    const otherTicket = await ticketFor(newId(), "alice");
    expect((await upgrade(id, "bogus")).status).toBe(401);
    expect((await upgrade(id, otherTicket)).status).toBe(401);
    const plain = new Request(`${ORIGIN}/api/encounters/${id}/ws?ticket=x`);
    expect((await handleRequest(plain, env, testAuth)).status).toBe(426);
  });

  it("refuses an expired ticket", async () => {
    const id = newId();
    const ticket = await ticketFor(id, "alice");
    await runInDurableObject(
      env.ENCOUNTER_SESSION.getByName(id),
      (_instance, state) => {
        state.storage.sql.exec(
          "UPDATE tickets SET expires_at = ?",
          Date.now() - 1,
        );
      },
    );
    expect((await upgrade(id, ticket)).status).toBe(401);
  });

  it("replaces the old socket on reconnect", async () => {
    const id = newId();
    const first = await upgrade(id, await ticketFor(id, "alice"));
    const old = first.webSocket;
    if (old === null || old === undefined) throw new Error("no socket");
    old.accept();
    const closed = new Promise<number>((resolve) => {
      old.addEventListener("close", (event) => resolve(event.code));
    });
    const second = await upgrade(id, await ticketFor(id, "alice"));
    expect(second.status).toBe(101);
    second.webSocket?.accept();
    expect(await closed).toBe(CLOSE_REPLACED);
    second.webSocket?.close();
  });
});

async function get(path: string, uid: string | null): Promise<Response> {
  const headers = new Headers();
  if (uid !== null)
    headers.set("authorization", `Bearer ${await signToken(uid)}`);
  return handleRequest(
    new Request(`${ORIGIN}${path}`, { headers }),
    env,
    testAuth,
  );
}

function summary(encounterId: string): EncounterSummary {
  return {
    encounterId,
    revision: 1,
    partial: false,
    timeline: [],
    coaching: [],
    audio: [],
    written: true,
    overview: [],
  };
}

describe("GET /api/encounters", () => {
  it("lists only the user's own stops, with live status", async () => {
    const uid = `user-${crypto.randomUUID()}`;
    const first = newId();
    const second = newId();
    await ticketFor(first, uid);
    await ticketFor(second, uid);
    await ticketFor(second, uid);
    await ticketFor(newId(), "someone-else");
    await env.ENCOUNTER_SESSION.getByName(first).saveSummary(summary(first));

    const response = await get("/api/encounters", uid);
    expect(response.status).toBe(200);
    const body: ListStopsResponse = await response.json();
    expect(body.stops).toHaveLength(2);
    const byId = new Map(body.stops.map((stop) => [stop.encounterId, stop]));
    expect(byId.get(first)).toMatchObject({
      status: "open",
      summaryReady: true,
    });
    expect(byId.get(second)).toMatchObject({
      status: "open",
      summaryReady: false,
    });
    expect(Date.parse(byId.get(first)?.startedAt ?? "")).not.toBeNaN();
  });

  it("orders stops newest first", async () => {
    const account = env.USER_ACCOUNT.getByName(`user-${crypto.randomUUID()}`);
    await account.addStop("older", 1000);
    await account.addStop("newer", 2000);
    await account.addStop("older", 3000);
    expect(await account.stopIds()).toEqual(["newer", "older"]);
  });

  it("requires a token", async () => {
    expect((await get("/api/encounters", null)).status).toBe(401);
  });
});

describe("GET /api/encounters/{id}/summary", () => {
  it("is 404 until ready, then returned to the owner only", async () => {
    const id = newId();
    await ticketFor(id, "alice");
    expect((await get(`/api/encounters/${id}/summary`, "alice")).status).toBe(
      404,
    );
    await env.ENCOUNTER_SESSION.getByName(id).saveSummary(summary(id));
    const response = await get(`/api/encounters/${id}/summary`, "alice");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary(id));
    expect((await get(`/api/encounters/${id}/summary`, "mallory")).status).toBe(
      404,
    );
  });
});

describe("GET /api/encounters/{id}/audio/{seq}", () => {
  it("streams the stored window to the owner only", async () => {
    const id = newId();
    await ticketFor(id, "alice");
    await env.AUDIO.put(audioKey(id, 3), new Uint8Array([1, 2, 3]));
    const response = await get(`/api/encounters/${id}/audio/3`, "alice");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect((await get(`/api/encounters/${id}/audio/3`, "mallory")).status).toBe(
      404,
    );
    expect((await get(`/api/encounters/${id}/audio/4`, "alice")).status).toBe(
      404,
    );
    expect(
      (await get(`/api/encounters/${newId()}/audio/3`, "alice")).status,
    ).toBe(404);
  });

  it("rejects a non-numeric seq and the wrong method", async () => {
    const id = newId();
    expect((await get(`/api/encounters/${id}/audio/x`, "alice")).status).toBe(
      404,
    );
    const post = new Request(`${ORIGIN}/api/encounters/${id}/summary`, {
      method: "POST",
    });
    expect((await handleRequest(post, env, testAuth)).status).toBe(405);
  });
});
