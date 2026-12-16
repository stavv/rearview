import {
  env,
  introspectWorkflowInstance,
  runInDurableObject,
} from "cloudflare:test";
import type {
  CreateEncounterResponse,
  EncounterSummary,
} from "@rearview/shared";
import { encodeAudioFrame } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { encodeWav } from "../../src/audio/wav";
import { summaryInstanceId } from "../../src/config";
import { keywordFinder } from "../../src/corpus/find-sections";
import { handleRequest } from "../../src/http/router";
import type { EncounterSession } from "../../src/session/encounter-session";
import { signToken, testAuth } from "../fixtures/tokens";

const ORIGIN = "https://rearview.test";

/** Creates an encounter whose STT returns `texts[seq]` as one word, sends the windows, then ends it. */
async function recordAndEnd(id: string, texts: string[]): Promise<void> {
  const created = await handleRequest(
    new Request(`${ORIGIN}/api/encounters/${id}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await signToken("alice")}` },
    }),
    env,
    testAuth,
  );
  const { ticket }: CreateEncounterResponse = await created.json();
  const stub = env.ENCOUNTER_SESSION.getByName(id);
  await runInDurableObject(stub, (instance: EncounterSession) => {
    let call = 0;
    instance.speechToText = async () => {
      const text = texts[call++] ?? "";
      return text === "" ? [] : [{ text, startMs: 1000, endMs: 2000 }];
    };
    instance.coach = async () => ({ speaker: "unattributed", line: null });
    instance.findSections = keywordFinder;
  });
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
  const messages: string[] = [];
  const ended = new Promise<void>((resolve) => {
    ws.addEventListener("message", (event) => {
      if (typeof event.data === "string") messages.push(event.data);
      if (typeof event.data === "string" && event.data.includes('"ended"'))
        resolve();
    });
  });
  for (const [seq] of texts.entries()) {
    const wav = encodeWav({ data: new Uint8Array(160_000) });
    ws.send(
      encodeAudioFrame(
        { type: "audio", seq, tStartMs: seq * 5000, tEndMs: (seq + 1) * 5000 },
        wav,
      ),
    );
  }
  ws.send(JSON.stringify({ type: "end" }));
  await ended;
  ws.close();
}

function storedSummary(id: string): Promise<EncounterSummary | null> {
  return runInDurableObject(
    env.ENCOUNTER_SESSION.getByName(id),
    (instance: EncounterSession) => instance.getSummary(),
  );
}

describe("EncounterSummary Workflow", () => {
  it("splits lines where the voice changes and names each voice once", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.ENCOUNTER_SUMMARY,
      summaryInstanceId(id, 1),
    );
    await instance.modify(async (m) => {
      await m.mockStepResult({ name: "speakers" }, [
        { startMs: 900, endMs: 2100, voice: "v0" },
        { startMs: 10_400, endMs: 11_600, voice: "you" },
      ]);
      await m.mockStepResult({ name: "voices" }, { v0: "officer" });
      await m.mockStepResult({ name: "overview" }, []);
    });
    await recordAndEnd(id, ["License?", "", "Here."]);
    await instance.waitForStatus("complete");

    // The signature's voice ("you") is the user without asking the LLM.
    expect((await storedSummary(id))?.timeline).toEqual([
      { startMs: 1000, endMs: 2000, speaker: "officer", text: "License?" },
      { startMs: 10_500, endMs: 11_500, speaker: "user", text: "Here." },
    ]);
  });

  it("without voices, groups the words into lines, writes the overview and persists the summary", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.ENCOUNTER_SUMMARY,
      summaryInstanceId(id, 1),
    );
    await instance.modify(async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError({ name: "speakers" }, new Error("too big"));
      await m.mockStepError(
        { name: "speakers-part-1" },
        new Error("3040: capacity"),
      );
      await m.mockStepResult({ name: "conversation-1" }, [
        { first: 0, last: 0, speaker: "officer" },
        { first: 1, last: 1, speaker: "user" },
      ]);
      await m.mockStepResult({ name: "overview" }, [
        { kind: "question", text: "Asked for license.", tMs: 1000 },
      ]);
    });
    await recordAndEnd(id, ["License?", "", "Here."]);
    await instance.waitForStatus("complete");

    expect(await storedSummary(id)).toEqual({
      encounterId: id,
      revision: 1,
      partial: false,
      written: true,
      timeline: [
        { startMs: 1000, endMs: 2000, speaker: "officer", text: "License?" },
        // The fake STT says 1000 ms into audio that starts with 500 ms of the previous window.
        { startMs: 10_500, endMs: 11_500, speaker: "user", text: "Here." },
      ],
      coaching: [],
      audio: [
        { seq: 0, startMs: 0, endMs: 5000 },
        { seq: 1, startMs: 5000, endMs: 10_000 },
        { seq: 2, startMs: 10_000, endMs: 15_000 },
      ],
      overview: [{ kind: "question", text: "Asked for license.", tMs: 1000 }],
    });
  });

  it("keeps every word when the LLM steps keep failing", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.ENCOUNTER_SUMMARY,
      summaryInstanceId(id, 1),
    );
    await instance.modify(async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError({ name: "speakers" }, new Error("3036"));
      await m.mockStepError({ name: "speakers-part-1" }, new Error("3036"));
      await m.mockStepError(
        { name: "conversation-1" },
        new Error("3036: Account limited"),
      );
      await m.mockStepError(
        { name: "overview" },
        new Error("3036: Account limited"),
      );
    });
    await recordAndEnd(id, ["License?", "Here."]);
    await instance.waitForStatus("complete");

    const summary = await storedSummary(id);
    expect(summary?.written).toBe(false);
    expect(summary?.overview).toEqual([]);
    // Fallback: split at the pause, nobody named. (Window 1 audio starts 500 ms early: overlap.)
    expect(summary?.timeline).toEqual([
      { startMs: 1000, endMs: 2000, speaker: "unattributed", text: "License?" },
      { startMs: 5500, endMs: 6500, speaker: "unattributed", text: "Here." },
    ]);
  });

  it("never lets an older revision overwrite a newer one, and skips a superseded run", async () => {
    const id = crypto.randomUUID();
    const stub = env.ENCOUNTER_SESSION.getByName(id);
    await handleRequest(
      new Request(`${ORIGIN}/api/encounters/${id}`, {
        method: "POST",
        headers: { authorization: `Bearer ${await signToken("alice")}` },
      }),
      env,
      testAuth,
    );
    const summary = (revision: number): EncounterSummary => ({
      encounterId: id,
      revision,
      partial: true,
      timeline: [],
      coaching: [],
      audio: [],
      written: true,
      overview: [{ kind: "issue", text: `r${revision}`, tMs: 0 }],
    });
    await stub.saveSummary(summary(2));
    await stub.saveSummary(summary(1));
    expect((await stub.getSummary())?.revision).toBe(2);

    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec("UPDATE encounter SET summary_revision = 2");
    });
    expect(await stub.getLog(1)).toBeNull();
    expect(await stub.getLog(2)).toEqual({
      status: "open",
      rows: [],
      words: [],
      coaching: [],
    });
  });
});
