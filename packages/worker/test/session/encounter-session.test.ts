import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import {
  type CreateEncounterResponse,
  encodeAudioFrame,
  type ServerMessage,
  type Speaker,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { encodeWav } from "../../src/audio/wav";
import type { Coach, CoachRequest } from "../../src/coach/types";
import { audioKey, summaryInstanceId } from "../../src/config";
import { keywordFinder } from "../../src/corpus/find-sections";
import { handleRequest } from "../../src/http/router";
import type { EncounterSession } from "../../src/session/encounter-session";
import type { SpeechToText, SttRequest } from "../../src/speech/whisper";
import { TEST_CORPUS } from "../fixtures/corpus";
import { signToken, testAuth } from "../fixtures/tokens";

const ORIGIN = "https://rearview.test";

interface Client {
  id: string;
  ws: WebSocket;
  next: () => Promise<ServerMessage>;
}

/** Records STT requests and answers with no words. */
function silentStt(): { stt: SpeechToText; requests: SttRequest[] } {
  const requests: SttRequest[] = [];
  return {
    requests,
    stt: async (request) => {
      requests.push(request);
      return [];
    },
  };
}

function useStt(id: string, stt: SpeechToText): Promise<void> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (instance: EncounterSession) => {
      instance.speechToText = stt;
    },
  );
}

function settled(id: string): Promise<void> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (instance: EncounterSession) => instance.settled(),
  );
}

/** Creates an encounter for "alice", opens its WebSocket and installs `stt` (silent by default). */
async function connect(
  id: string = crypto.randomUUID(),
  stt: SpeechToText = silentStt().stt,
): Promise<Client> {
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
  await useStt(id, stt);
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

/** 5 s of 16 kHz 16-bit mono audio whose bytes all equal `seq`. */
function wav(seq: number): Uint8Array {
  return encodeWav({ data: new Uint8Array(160_000).fill(seq) });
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

function windowRow(
  id: string,
  seq: number,
): Promise<{ text: string | null; overlap_ms: number | null }> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (_instance, state) =>
      state.storage.sql
        .exec<{ text: string | null; overlap_ms: number | null }>(
          "SELECT text, overlap_ms FROM windows WHERE seq = ?",
          seq,
        )
        .one(),
  );
}

describe("EncounterSession speech-to-text", () => {
  it("prepends 0.5 s of the previous window and keeps only this window's words", async () => {
    const id = crypto.randomUUID();
    const requests: SttRequest[] = [];
    const answers = [
      // Window 0 (no overlap): "hello" ends inside, "license" straddles the 5 s end (midpoint 5.1 s).
      [
        { text: " Hello", startMs: 1000, endMs: 1400 },
        { text: " license", startMs: 4800, endMs: 5400 },
      ],
      // Window 1 (0.5 s overlap): "license" again at 0.3–0.9 s (midpoint 5.1 s), then "registration".
      [
        { text: " license", startMs: 300, endMs: 900 },
        { text: " and registration.", startMs: 1000, endMs: 2000 },
      ],
    ];
    const client = await connect(id, async (request) => {
      requests.push(request);
      return answers[requests.length - 1] ?? [];
    });
    sendWindow(client, 0);
    await client.next();
    sendWindow(client, 1);
    await client.next();
    await settled(id);

    expect(requests[0]?.wav.length).toBe(44 + 160_000);
    expect(requests[0]?.initialPrompt).toBeNull();
    // 0.5 s at 16 kHz × 2 bytes = 16,000 bytes of window 0 (filled with 0), then window 1 (filled with 1).
    expect(requests[1]?.wav.length).toBe(44 + 16_000 + 160_000);
    expect(requests[1]?.wav[44]).toBe(0);
    expect(requests[1]?.wav[44 + 16_000]).toBe(1);
    expect(requests[1]?.initialPrompt).toBe("Hello");

    expect(await windowRow(id, 0)).toEqual({ text: "Hello", overlap_ms: 0 });
    expect(await windowRow(id, 1)).toEqual({
      text: "license and registration.",
      overlap_ms: 500,
    });
    // Each word is kept once, in encounter time, for the summary to regroup across the edge.
    expect(
      (await env.ENCOUNTER_SESSION.getByName(id).getLog(0))?.words,
    ).toEqual([
      { text: " Hello", startMs: 1000, endMs: 1400 },
      { text: " license", startMs: 4800, endMs: 5400 },
      { text: " and registration.", startMs: 5500, endMs: 6500 },
    ]);
    client.ws.close();
  });

  it("skips the overlap when the previous window wasn't just transcribed", async () => {
    const { stt, requests } = silentStt();
    const client = await connect(crypto.randomUUID(), stt);
    sendWindow(client, 4);
    await client.next();
    await settled(client.id);
    expect(requests[0]?.wav.length).toBe(44 + 160_000);
    client.ws.close();
  });

  it("keeps the audio and announces stt_failed once when STT fails", async () => {
    const client = await connect(crypto.randomUUID(), async () => {
      throw new Error("AI down");
    });
    sendWindow(client, 0);
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    expect(await client.next()).toEqual({
      type: "degraded",
      reason: "stt_failed",
    });
    sendWindow(client, 1);
    expect(await client.next()).toEqual({ type: "ack", seq: 1 });
    await settled(client.id);
    expect(await windowRow(client.id, 1)).toEqual({
      text: null,
      overlap_ms: null,
    });
    expect(await env.AUDIO.head(audioKey(client.id, 1))).not.toBeNull();
    client.ws.close();
  });

  it("stores a window that isn't valid WAV, without STT", async () => {
    const { stt, requests } = silentStt();
    const client = await connect(crypto.randomUUID(), stt);
    client.ws.send(
      encodeAudioFrame(
        { type: "audio", seq: 0, tStartMs: 0, tEndMs: 5000 },
        new Uint8Array(8),
      ),
    );
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    expect(await client.next()).toEqual({
      type: "degraded",
      reason: "stt_failed",
    });
    expect(requests).toHaveLength(0);
    client.ws.close();
  });
});

/** STT that returns the given words for each window in turn (times relative to the sent audio). */
function scriptedStt(
  perWindow: { text: string; startMs: number; endMs: number }[][],
): SpeechToText {
  let call = 0;
  return async () => perWindow[call++] ?? [];
}

function useCoach(id: string, coach: Coach): Promise<void> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (instance: EncounterSession) => {
      instance.coach = coach;
      instance.corpus = TEST_CORPUS;
      instance.findSections = keywordFinder;
    },
  );
}

function speakers(id: string): Promise<string[]> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (_instance, state) =>
      state.storage.sql
        .exec<{ speaker: string }>("SELECT speaker FROM windows ORDER BY seq")
        .toArray()
        .map((row) => row.speaker),
  );
}

describe("EncounterSession coaching", () => {
  it("sends one turn to the coach after a pause, labels its windows and speaks the line", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([
        // Window 0: the officer starts at 3 s and is still talking at the 5 s cut.
        [
          { text: "Can", startMs: 3000, endMs: 3400 },
          { text: "I", startMs: 3500, endMs: 3700 },
          { text: "search", startMs: 4200, endMs: 4800 },
        ],
        // Window 1 (0.5 s overlap): "your car?" then silence from 6.2 s.
        [
          { text: "your", startMs: 500, endMs: 800 },
          { text: "car?", startMs: 900, endMs: 1200 },
        ],
      ]),
    );
    const requests: CoachRequest[] = [];
    await useCoach(id, async (request) => {
      requests.push(request);
      return {
        speaker: "officer",
        line: {
          type: "coach",
          text: "You can calmly say you don't consent.",
          citation: null,
        },
      };
    });
    sendWindow(client, 0);
    await client.next();
    await settled(id);
    expect(requests).toHaveLength(0);
    sendWindow(client, 1);
    await client.next();
    expect(await client.next()).toEqual({
      type: "coach",
      text: "You can calmly say you don't consent.",
      citation: null,
    });
    await settled(id);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.turnText).toBe("Can I search your car?");
    expect(requests[0]?.sections.map((s) => s.id)).toEqual(["consent-search"]);
    expect(await speakers(id)).toEqual(["officer", "officer"]);
    // Stored for the summary at the end of the turn it answered ("car?" ends at 5.7 s).
    expect(
      (await env.ENCOUNTER_SESSION.getByName(id).getLog(0))?.coaching,
    ).toEqual([
      {
        tMs: 5700,
        text: "You can calmly say you don't consent.",
        citation: null,
      },
    ]);
    client.ws.close();
  });

  it("stores a cited coaching line with its citation, in time order", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([
        [
          { text: "License.", startMs: 0, endMs: 600 },
          { text: "Registration.", startMs: 2000, endMs: 2600 },
        ],
      ]),
    );
    const citation = {
      sectionId: "documents",
      level: "state" as const,
      source: "Fixture Law § 1",
    };
    let call = 0;
    await useCoach(id, async () => ({
      speaker: "officer",
      line: { type: "coach", text: `Line ${call++}.`, citation },
    }));
    sendWindow(client, 0);
    await client.next();
    await settled(id);
    expect(
      (await env.ENCOUNTER_SESSION.getByName(id).getLog(0))?.coaching,
    ).toEqual([
      { tMs: 600, text: "Line 0.", citation },
      { tMs: 2600, text: "Line 1.", citation },
    ]);
    client.ws.close();
  });

  it("marks a window unattributed when two turns in it get different speakers", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([
        [
          { text: "License.", startMs: 0, endMs: 600 },
          { text: "Okay.", startMs: 2000, endMs: 2400 },
        ],
      ]),
    );
    const labels = ["officer", "user"] as const;
    let call = 0;
    await useCoach(id, async () => ({
      speaker: labels[call++] ?? "unattributed",
      line: null,
    }));
    sendWindow(client, 0);
    await client.next();
    await settled(id);
    expect(await speakers(id)).toEqual(["unattributed"]);
    client.ws.close();
  });

  it("announces a coaching failure once and keeps the labels unattributed", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([
        [{ text: "Hello.", startMs: 0, endMs: 500 }],
        [{ text: "Hi.", startMs: 1000, endMs: 1500 }],
      ]),
    );
    await useCoach(id, async () => {
      throw new Error("3036: Account limited");
    });
    sendWindow(client, 0);
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    expect(await client.next()).toEqual({ type: "degraded", reason: "quota" });
    sendWindow(client, 1);
    expect(await client.next()).toEqual({ type: "ack", seq: 1 });
    await settled(id);
    expect(await speakers(id)).toEqual(["unattributed", "unattributed"]);
    client.ws.close();
  });

  it("keeps coaching and summarizing after one turn throws", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([
        [{ text: "Hello.", startMs: 0, endMs: 500 }],
        [{ text: "Hi.", startMs: 1000, endMs: 1500 }],
      ]),
    );
    const turns: string[] = [];
    await useCoach(id, async (request) => {
      turns.push(request.turnText);
      if (turns.length === 1) {
        // A broken decision: reading it throws outside the coach's own error handling.
        return {
          get speaker(): Speaker {
            throw new Error("broken decision");
          },
          line: null,
        };
      }
      return { speaker: "officer", line: null };
    });
    sendWindow(client, 0);
    expect(await client.next()).toEqual({ type: "ack", seq: 0 });
    await settled(id);
    sendWindow(client, 1);
    expect(await client.next()).toEqual({ type: "ack", seq: 1 });
    await settled(id);
    expect(turns).toEqual(["Hello.", "Hi."]);
    expect(await speakers(id)).toEqual(["unattributed", "officer"]);
    expect(await env.ENCOUNTER_SESSION.getByName(id).getLog(0)).not.toBeNull();
    client.ws.close();
  });

  it("doesn't coach once the encounter is no longer open", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([[{ text: "Hello.", startMs: 0, endMs: 500 }]]),
    );
    const requests: CoachRequest[] = [];
    await useCoach(id, async (request) => {
      requests.push(request);
      return { speaker: "user", line: null };
    });
    client.ws.send(JSON.stringify({ type: "end" }));
    await client.next();
    sendWindow(client, 0);
    await client.next();
    await settled(id);
    expect(requests).toHaveLength(0);
    client.ws.close();
  });

  it("doesn't coach on old audio resent long after it was recorded", async () => {
    const id = crypto.randomUUID();
    const client = await connect(
      id,
      scriptedStt([[{ text: "Hello.", startMs: 0, endMs: 500 }]]),
    );
    const requests: CoachRequest[] = [];
    await useCoach(id, async (request) => {
      requests.push(request);
      return { speaker: "user", line: null };
    });
    await runInDurableObject(
      env.ENCOUNTER_SESSION.getByName(id),
      (_instance, state) => {
        state.storage.sql.exec(
          "UPDATE encounter SET started_at = ?",
          new Date(Date.now() - 60_000).toISOString(),
        );
      },
    );
    sendWindow(client, 0);
    await client.next();
    await settled(id);
    expect(requests).toHaveLength(0);
    client.ws.close();
  });
});

describe("deleting while a window uploads", () => {
  it("leaves no audio behind when the upload finishes after the delete started", async () => {
    const client = await connect();
    const stub = env.ENCOUNTER_SESSION.getByName(client.id);
    // A plain flag, not a promise: resolving a promise from inside the Durable Object would run
    // the test's next step in the object's I/O context.
    const upload = {
      started: false,
      listed: false,
      released: false,
      finished: false,
    };
    await runInDurableObject(stub, (instance: EncounterSession) => {
      const bucket = env.AUDIO;
      instance.audio = {
        put: async (key, value, options) => {
          upload.started = true;
          // A timer, like real R2 I/O, lets other events into the object meanwhile.
          while (!upload.released) await scheduler.wait(1);
          const stored = await bucket.put(key, value, options);
          upload.finished = true;
          return stored;
        },
        list: (options) => {
          upload.listed = true;
          return bucket.list(options);
        },
        delete: (keys) => bucket.delete(keys),
      };
    });

    sendWindow(client, 0);
    while (!upload.started) await scheduler.wait(1);
    const deleted = stub.deleteStop("alice", { force: true });
    // Hold the upload until the delete has listed R2, or long enough that it would have.
    for (let i = 0; i < 50 && !upload.listed; i++) await scheduler.wait(2);
    upload.released = true;
    expect(await deleted).toEqual({ ok: true });
    while (!upload.finished) await scheduler.wait(1);

    const left = await env.AUDIO.list({ prefix: `encounters/${client.id}/` });
    expect(left.objects).toEqual([]);
    expect(await stub.getLog(1)).toBeNull();
  });
});
