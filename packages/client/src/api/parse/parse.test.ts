import { describe, expect, it } from "vitest";
import { parseServerMessage } from "./server-message";
import { parseCreateEncounterResponse, parseListStopsResponse } from "./stops";
import { parseEncounterSummary } from "./summary";

describe("parseServerMessage", () => {
  it("parses each message type", () => {
    expect(parseServerMessage('{"type":"ack","seq":3}')).toEqual({
      ok: true,
      value: { type: "ack", seq: 3 },
    });
    expect(
      parseServerMessage(
        JSON.stringify({
          type: "coach",
          text: "You can say: I don't consent to searches.",
          citation: { sectionId: "a/b", level: "federal", source: "4th Am." },
        }),
      ),
    ).toMatchObject({ ok: true, value: { type: "coach" } });
    expect(
      parseServerMessage(
        '{"type":"coach","text":"Stay calm.","citation":null}',
      ),
    ).toEqual({
      ok: true,
      value: { type: "coach", text: "Stay calm.", citation: null },
    });
    expect(parseServerMessage('{"type":"degraded","reason":"quota"}')).toEqual({
      ok: true,
      value: { type: "degraded", reason: "quota" },
    });
    expect(parseServerMessage('{"type":"ended","status":"closed"}')).toEqual({
      ok: true,
      value: { type: "ended", status: "closed" },
    });
  });

  it("drops extra fields", () => {
    expect(parseServerMessage('{"type":"ack","seq":1,"x":2}')).toEqual({
      ok: true,
      value: { type: "ack", seq: 1 },
    });
  });

  it.each([
    "not json",
    "[]",
    '{"type":"ack","seq":-1}',
    '{"type":"ack","seq":"1"}',
    '{"type":"coach","text":"  "}',
    '{"type":"coach","text":"x","citation":{"sectionId":"a","level":"moon","source":"s"}}',
    '{"type":"degraded","reason":"bored"}',
    '{"type":"ended","status":"gone"}',
    '{"type":"hello"}',
  ])("rejects %s", (text) => {
    expect(parseServerMessage(text).ok).toBe(false);
  });
});

describe("HTTP responses", () => {
  it("parses a ticket", () => {
    expect(parseCreateEncounterResponse({ ticket: "t" })).toEqual({
      ok: true,
      value: { ticket: "t" },
    });
    expect(parseCreateEncounterResponse({ ticket: "" }).ok).toBe(false);
    expect(parseCreateEncounterResponse(null).ok).toBe(false);
  });

  it("parses the stops list", () => {
    const stop = {
      encounterId: "e1",
      startedAt: "2026-12-15T10:00:00Z",
      status: "interrupted",
      summaryReady: false,
    };
    expect(parseListStopsResponse({ stops: [stop] })).toEqual({
      ok: true,
      value: { stops: [stop] },
    });
    expect(
      parseListStopsResponse({ stops: [{ ...stop, status: "lost" }] }).ok,
    ).toBe(false);
  });

  it("parses a summary and rejects bad lines, windows and items", () => {
    const summary = {
      encounterId: "e1",
      revision: 1,
      partial: true,
      timeline: [
        { startMs: 0, endMs: 900, speaker: "unattributed", text: "Hi" },
      ],
      coaching: [
        { tMs: 1200, text: "Stay calm.", citation: null },
        {
          tMs: 4000,
          text: "You can decline a search.",
          citation: { sectionId: "s", level: "federal", source: "4th Am." },
        },
      ],
      audio: [{ seq: 0, startMs: 0, endMs: 5000 }],
      written: true,
      overview: [{ kind: "question", text: "Where are you going?", tMs: 0 }],
    };
    expect(parseEncounterSummary(summary)).toEqual({
      ok: true,
      value: summary,
    });
    const bad = [
      { timeline: [{ startMs: 0, endMs: 1, speaker: "driver", text: "Hi" }] },
      { coaching: [{ tMs: -1, text: "x", citation: null }] },
      { audio: [{ seq: 0, startMs: 0 }] },
      { overview: [{ kind: "verdict", text: "x", tMs: 0 }] },
      { overview: "none" },
    ];
    for (const change of bad) {
      expect(parseEncounterSummary({ ...summary, ...change }).ok).toBe(false);
    }
    // The format before conversation lines: no audio list, plain string lists.
    const { audio: _, overview: __, ...older } = summary;
    expect(parseEncounterSummary({ ...older, questionsAsked: [] }).ok).toBe(
      false,
    );
  });
});
