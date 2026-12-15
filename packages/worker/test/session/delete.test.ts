import { env, runInDurableObject } from "cloudflare:test";
import type {
  CreateEncounterResponse,
  EncounterSummary,
  ListStopsResponse,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { audioKey } from "../../src/config";
import { handleRequest } from "../../src/http/router";
import { CLOSE_DELETED } from "../../src/session/socket";
import { signToken, testAuth } from "../fixtures/tokens";

const ORIGIN = "https://rearview.test";

async function call(
  method: string,
  path: string,
  uid: string | null,
): Promise<Response> {
  const headers = new Headers();
  if (uid !== null)
    headers.set("authorization", `Bearer ${await signToken(uid)}`);
  return handleRequest(
    new Request(`${ORIGIN}${path}`, { method, headers }),
    env,
    testAuth,
  );
}

function newUser(): string {
  return `user-${crypto.randomUUID()}`;
}

/** Creates a stop for `uid` with two stored windows and a summary, and sets its status. */
async function stopWithData(
  uid: string,
  status: "open" | "closed" | "interrupted",
): Promise<string> {
  const id = crypto.randomUUID();
  expect((await call("POST", `/api/encounters/${id}`, uid)).ok).toBe(true);
  await env.AUDIO.put(audioKey(id, 0), new Uint8Array([1]));
  await env.AUDIO.put(audioKey(id, 1), new Uint8Array([2]));
  const stub = env.ENCOUNTER_SESSION.getByName(id);
  await stub.saveSummary(summary(id, 1));
  await runInDurableObject(stub, (_instance, state) => {
    state.storage.sql.exec("UPDATE encounter SET status = ?", status);
  });
  return id;
}

function summary(encounterId: string, revision: number): EncounterSummary {
  return {
    encounterId,
    revision,
    partial: false,
    timeline: [],
    coaching: [],
    audio: [],
    written: true,
    overview: [],
  };
}

async function listed(uid: string): Promise<string[]> {
  const body: ListStopsResponse = await (
    await call("GET", "/api/encounters", uid)
  ).json();
  return body.stops.map((stop) => stop.encounterId);
}

async function audioKeys(id: string): Promise<string[]> {
  const page = await env.AUDIO.list({ prefix: `encounters/${id}/` });
  return page.objects.map((object) => object.key);
}

describe("DELETE /api/encounters/{id}", () => {
  it("deletes the audio, the summary and the list row, and is safe to repeat", async () => {
    const uid = newUser();
    const id = await stopWithData(uid, "closed");
    const keep = await stopWithData(uid, "closed");

    expect((await call("DELETE", `/api/encounters/${id}`, uid)).status).toBe(
      204,
    );
    expect(await audioKeys(id)).toEqual([]);
    expect(await audioKeys(keep)).toHaveLength(2);
    expect(await listed(uid)).toEqual([keep]);
    expect(
      (await call("GET", `/api/encounters/${id}/summary`, uid)).status,
    ).toBe(404);
    // A retry, for example after a lost response, still succeeds.
    expect((await call("DELETE", `/api/encounters/${id}`, uid)).status).toBe(
      204,
    );
  });

  it("deletes an interrupted stop, but refuses one that is still recording", async () => {
    const uid = newUser();
    const interrupted = await stopWithData(uid, "interrupted");
    const open = await stopWithData(uid, "open");
    expect(
      (await call("DELETE", `/api/encounters/${interrupted}`, uid)).status,
    ).toBe(204);
    expect((await call("DELETE", `/api/encounters/${open}`, uid)).status).toBe(
      409,
    );
    expect(await audioKeys(open)).toHaveLength(2);
  });

  it("answers 404 to anyone but the owner, and deletes nothing", async () => {
    const id = await stopWithData(newUser(), "closed");
    expect(
      (await call("DELETE", `/api/encounters/${id}`, "mallory")).status,
    ).toBe(404);
    expect(
      (await call("DELETE", `/api/encounters/${crypto.randomUUID()}`, "x"))
        .status,
    ).toBe(404);
    expect((await call("DELETE", `/api/encounters/${id}`, null)).status).toBe(
      401,
    );
    expect(await audioKeys(id)).toHaveLength(2);
  });

  it("never brings a deleted stop back: no late summary, no re-create", async () => {
    const uid = newUser();
    const id = await stopWithData(uid, "closed");
    await call("DELETE", `/api/encounters/${id}`, uid);
    const stub = env.ENCOUNTER_SESSION.getByName(id);

    // A summary Workflow that was still running finds no log and writes nothing.
    expect(await stub.getLog(2)).toBeNull();
    await stub.saveSummary(summary(id, 2));
    expect(await stub.getSummary()).toBeNull();
    // A phone resending old audio can't create the stop again.
    expect((await call("POST", `/api/encounters/${id}`, uid)).status).toBe(404);
    expect(await listed(uid)).toEqual([]);
  });
});

describe("DELETE /api/account", () => {
  it("deletes every stop, open ones too, and closes their sockets", async () => {
    const uid = newUser();
    const closed = await stopWithData(uid, "closed");
    const open = await stopWithData(uid, "open");
    const other = await stopWithData(newUser(), "closed");

    const created: CreateEncounterResponse = await (
      await call("POST", `/api/encounters/${open}`, uid)
    ).json();
    const upgraded = await handleRequest(
      new Request(
        `${ORIGIN}/api/encounters/${open}/ws?ticket=${created.ticket}`,
        {
          headers: { upgrade: "websocket" },
        },
      ),
      env,
      testAuth,
    );
    const ws = upgraded.webSocket;
    if (ws === null || ws === undefined) throw new Error("no socket");
    ws.accept();
    const closedWith = new Promise<number>((resolve) => {
      ws.addEventListener("close", (event) => resolve(event.code));
    });

    expect((await call("DELETE", "/api/account", uid)).status).toBe(204);
    expect(await closedWith).toBe(CLOSE_DELETED);
    expect(await audioKeys(closed)).toEqual([]);
    expect(await audioKeys(open)).toEqual([]);
    expect(await audioKeys(other)).toHaveLength(2);
    expect(await listed(uid)).toEqual([]);
    // Nothing left: a repeat is fine.
    expect((await call("DELETE", "/api/account", uid)).status).toBe(204);
  });

  it("requires a token and DELETE", async () => {
    expect((await call("DELETE", "/api/account", null)).status).toBe(401);
    expect((await call("GET", "/api/account", "alice")).status).toBe(405);
  });
});
