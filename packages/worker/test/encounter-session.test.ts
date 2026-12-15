import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  type CreateEncounterResponse,
  encodeAudioFrame,
  type ServerMessage,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { audioKey, summaryInstanceId } from "../src/config";
import { handleRequest } from "../src/router";
import { signToken, testAuth } from "./fixtures/tokens";

const ORIGIN = "https://rearview.test";

interface Client {
  id: string;
  ws: WebSocket;
  next: () => Promise<ServerMessage>;
}

/** Creates an encounter for "alice" and opens its WebSocket. */
async function connect(id: string = crypto.randomUUID()): Promise<Client> {
  const created = await handleRequest(
    new Request(`${ORIGIN}/api/encounters/${id}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await signToken("alice")}` },
    }),
    env,
    testAuth,
  );
  const { ticket }: CreateEncounterResponse = await created.json();
  const upgraded = await handleRequest(
    new Request(`${ORIGIN}/api/encounters/${id}/ws?ticket=${ticket}`, {
      headers: { upgrade: "websocket" },
    }),
    env,
    testAuth,
  );
  const ws = upgraded.webSocket;
  if (ws === null || ws === undefined) throw new Error("no socket");
  ws.accept();
  const queue: ServerMessage[] = [];
  const waiting: ((message: ServerMessage) => void)[] = [];
  ws.addEventListener("message", (event) => {
    if (typeof event.data !== "string") throw new Error("expected text");
    // Test-only: messages come from our own DO, already typed as ServerMessage.
    const message: ServerMessage = JSON.parse(event.data);
    const resolve = waiting.shift();
    if (resolve === undefined) queue.push(message);
    else resolve(message);
  });
  const next = (): Promise<ServerMessage> => {
    const queued = queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => waiting.push(resolve));
  };
  return { id, ws, next };
}

function wav(seq: number): Uint8Array {
  return new Uint8Array([82, 73, 70, 70, seq, 1, 2, 3]);
}

function sendWindow(client: Client, seq: number): void {
  client.ws.send(
    encodeAudioFrame(
      { type: "audio", seq, tStartMs: seq * 5000, tEndMs: (seq + 1) * 5000 },
      wav(seq),
    ),
  );
}

interface Snapshot {
  status: string;
  summaryRevision: number;
  startedRevision: number;
  needsSummary: number;
  windows: number;
}

function snapshot(id: string): Promise<Snapshot> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (_instance, state) => {
      const row = state.storage.sql
        .exec<{
          status: string;
          summary_revision: number;
          started_revision: number;
          needs_summary: number;
        }>(
          "SELECT status, summary_revision, started_revision, needs_summary FROM encounter",
        )
        .one();
      const windows = state.storage.sql
        .exec<{ n: number }>("SELECT count(*) AS n FROM windows")
        .one().n;
      return {
        status: row.status,
        summaryRevision: row.summary_revision,
        startedRevision: row.started_revision,
        needsSummary: row.needs_summary,
        windows,
      };
    },
  );
}

/** Pretends the timeout has passed since the last window, then fires the alarm. */
async function fireTimeout(id: string): Promise<void> {
  const stub = env.ENCOUNTER_SESSION.getByName(id);
  await runInDurableObject(stub, (_instance, state) => {
    state.storage.sql.exec("UPDATE encounter SET last_activity_at = 0");
  });
  expect(await runDurableObjectAlarm(stub)).toBe(true);
}

async function workflowExists(id: string, revision: number): Promise<boolean> {
  try {
    await env.ENCOUNTER_SUMMARY.get(summaryInstanceId(id, revision));
    return true;
  } catch {
    return false;
  }
}

describe("EncounterSession window intake", () => {
  it("stores the window in R2 and the log, then acks", async () => {
    const client = await connect();
    sendWindow(client, 0);
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    const object = await env.AUDIO.get(audioKey(client.id, 0));
    expect(
      new Uint8Array(await (object?.arrayBuffer() ?? new ArrayBuffer(0))),
    ).toEqual(wav(0));
    expect(object?.httpMetadata?.contentType).toBe("audio/wav");
    const snap = await snapshot(client.id);
    expect(snap).toMatchObject({ status: "open", windows: 1, needsSummary: 1 });
    client.ws.close();
  });

  it("acks a resend again without storing it twice", async () => {
    const client = await connect();
    sendWindow(client, 0);
    sendWindow(client, 0);
    sendWindow(client, 1);
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    expect(await client.next()).toEqual({ type: "ack", seq: 1 });
    expect((await snapshot(client.id)).windows).toBe(2);
    client.ws.close();
  });

  it("drops a malformed frame without acking", async () => {
    const client = await connect();
    client.ws.send(new Uint8Array([0, 0, 0, 99, 1, 2]));
    client.ws.send("not json");
    sendWindow(client, 3);
    expect(await client.next()).toEqual({ type: "ack", seq: 3 });
    expect((await snapshot(client.id)).windows).toBe(1);
    client.ws.close();
  });
});

describe("EncounterSession lifecycle", () => {
  it("closes on end and starts summary revision 1", async () => {
    const client = await connect();
    sendWindow(client, 0);
    await client.next();
    client.ws.send(JSON.stringify({ type: "end" }));
    expect(await client.next()).toEqual({ type: "ended", status: "closed" });
    expect(await snapshot(client.id)).toMatchObject({
      status: "closed",
      summaryRevision: 1,
      startedRevision: 1,
      needsSummary: 0,
    });
    expect(await workflowExists(client.id, 1)).toBe(true);
    client.ws.close();
  });

  it("marks a silent encounter interrupted when the alarm fires, and summarizes it", async () => {
    const client = await connect();
    sendWindow(client, 0);
    await client.next();
    await fireTimeout(client.id);
    expect(await snapshot(client.id)).toMatchObject({
      status: "interrupted",
      summaryRevision: 1,
    });
    expect(await workflowExists(client.id, 1)).toBe(true);
    client.ws.close();
  });

  it("closes an encounter whose client never sent a window", async () => {
    const client = await connect();
    client.ws.close();
    await fireTimeout(client.id);
    expect(await snapshot(client.id)).toMatchObject({
      status: "interrupted",
      summaryRevision: 1,
    });
  });

  it("stores late windows after an interruption and re-runs the summary", async () => {
    const id = crypto.randomUUID();
    const first = await connect(id);
    sendWindow(first, 0);
    await first.next();
    await fireTimeout(id);
    first.ws.close();

    const late = await connect(id);
    sendWindow(late, 1);
    expect(await late.next()).toEqual({ type: "ack", seq: 1 });
    expect(await snapshot(id)).toMatchObject({
      status: "interrupted",
      windows: 2,
      needsSummary: 1,
    });
    await runDurableObjectAlarm(env.ENCOUNTER_SESSION.getByName(id));
    expect(await snapshot(id)).toMatchObject({
      status: "interrupted",
      summaryRevision: 2,
      needsSummary: 0,
    });
    expect(await workflowExists(id, 2)).toBe(true);
    late.ws.close();
  });

  it("keeps the encounter open when the alarm fires before the timeout", async () => {
    const client = await connect();
    sendWindow(client, 0);
    await client.next();
    expect(
      await runDurableObjectAlarm(env.ENCOUNTER_SESSION.getByName(client.id)),
    ).toBe(true);
    expect(await snapshot(client.id)).toMatchObject({
      status: "open",
      summaryRevision: 0,
    });
    client.ws.close();
  });

  it("does nothing on an alarm after Stop when no late window arrived", async () => {
    const client = await connect();
    client.ws.send(JSON.stringify({ type: "end" }));
    await client.next();
    await runDurableObjectAlarm(env.ENCOUNTER_SESSION.getByName(client.id));
    expect(await snapshot(client.id)).toMatchObject({
      status: "closed",
      summaryRevision: 1,
    });
    client.ws.close();
  });

  it("treats an existing Workflow instance as already started", async () => {
    const client = await connect();
    await env.ENCOUNTER_SUMMARY.create({
      id: summaryInstanceId(client.id, 1),
      params: { encounterId: client.id, revision: 1 },
    });
    client.ws.send(JSON.stringify({ type: "end" }));
    expect(await client.next()).toEqual({ type: "ended", status: "closed" });
    expect(await snapshot(client.id)).toMatchObject({
      summaryRevision: 1,
      startedRevision: 1,
    });
    client.ws.close();
  });
});
