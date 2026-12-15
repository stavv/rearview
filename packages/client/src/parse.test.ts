import { describe, expect, it } from "vitest";
import {
  parseCreateEncounterResponse,
  parseEncounterSummary,
  parseListStopsResponse,
  parseServerMessage,
} from "./parse";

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

  it("parses a summary and rejects a bad speaker", () => {
    const summary = {
      encounterId: "e1",
      revision: 1,
      partial: true,
      timeline: [{ seq: 0, tStartMs: 0, speaker: "unattributed", text: "Hi" }],
      written: true,
      questionsAsked: ["Where are you going?"],
      answersGiven: [],
      possibleIssues: [],
    };
    expect(parseEncounterSummary(summary)).toEqual({
      ok: true,
      value: summary,
    });
    expect(
      parseEncounterSummary({
        ...summary,
        timeline: [{ seq: 0, tStartMs: 0, speaker: "driver", text: "Hi" }],
      }).ok,
    ).toBe(false);
    const { written: _, ...withoutWritten } = summary;
    expect(parseEncounterSummary(withoutWritten).ok).toBe(false);
  });
});
