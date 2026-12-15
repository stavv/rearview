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
import { summaryInstanceId } from "../src/config";
import type { EncounterSession } from "../src/encounter-session";
import { handleRequest } from "../src/router";
import { encodeWav } from "../src/wav";
import { signToken, testAuth } from "./fixtures/tokens";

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
  it("loads the log, writes the lists and persists the summary", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.ENCOUNTER_SUMMARY,
      summaryInstanceId(id, 1),
    );
    await instance.modify(async (m) => {
      await m.mockStepResult(
        { name: "summarize" },
        {
          questionsAsked: ["[0:01] License?"],
          answersGiven: ["[0:06] Here."],
          possibleIssues: [],
        },
      );
    });
    await recordAndEnd(id, ["License?", "", "Here."]);
    await instance.waitForStatus("complete");

    expect(await storedSummary(id)).toEqual({
      encounterId: id,
      revision: 1,
      partial: false,
      written: true,
      timeline: [
        { seq: 0, tStartMs: 0, speaker: "unattributed", text: "License?" },
        { seq: 2, tStartMs: 10_000, speaker: "unattributed", text: "Here." },
      ],
      questionsAsked: ["[0:01] License?"],
      answersGiven: ["[0:06] Here."],
      possibleIssues: [],
    });
  });

  it("keeps the timeline when the LLM step keeps failing", async () => {
    const id = crypto.randomUUID();
    await using instance = await introspectWorkflowInstance(
      env.ENCOUNTER_SUMMARY,
      summaryInstanceId(id, 1),
    );
    await instance.modify(async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError(
        { name: "summarize" },
        new Error("3036: Account limited"),
      );
    });
    await recordAndEnd(id, ["License?"]);
    await instance.waitForStatus("complete");

    const summary = await storedSummary(id);
    expect(summary?.written).toBe(false);
    expect(summary?.timeline).toHaveLength(1);
    expect(summary?.questionsAsked).toEqual([]);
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
      written: true,
      questionsAsked: [`r${revision}`],
      answersGiven: [],
      possibleIssues: [],
    });
    await stub.saveSummary(summary(2));
    await stub.saveSummary(summary(1));
    expect((await stub.getSummary())?.revision).toBe(2);

    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec("UPDATE encounter SET summary_revision = 2");
    });
    expect(await stub.getLog(1)).toBeNull();
    expect(await stub.getLog(2)).toEqual({ status: "open", rows: [] });
  });
});
