import { describe, expect, it } from "vitest";
import {
  buildSummaryMessages,
  clock,
  interpretSummary,
  NOT_TRANSCRIBED,
  timelineOf,
  writeSummary,
} from "../src/summarize";

describe("timelineOf", () => {
  it("drops silent windows and marks untranscribed ones", () => {
    expect(
      timelineOf([
        { seq: 0, tStartMs: 0, speaker: "officer", text: "License please." },
        { seq: 1, tStartMs: 5000, speaker: "unattributed", text: "" },
        { seq: 2, tStartMs: 10_000, speaker: "unattributed", text: null },
      ]),
    ).toEqual([
      { seq: 0, tStartMs: 0, speaker: "officer", text: "License please." },
      {
        seq: 2,
        tStartMs: 10_000,
        speaker: "unattributed",
        text: NOT_TRANSCRIBED,
      },
    ]);
  });
});

describe("summary prompt and output", () => {
  it("formats the transcript with clock times and speakers", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(65_400)).toBe("1:05");
    const [, user] = buildSummaryMessages([
      { seq: 13, tStartMs: 65_000, speaker: "officer", text: "Step out." },
    ]);
    expect(user?.content).toBe("TRANSCRIPT:\n[1:05] [officer] Step out.");
  });

  it("checks and trims the model's lists", () => {
    expect(
      interpretSummary({
        questions_asked: [" [0:05] Asked for license. ", ""],
        answers_given: [],
        possible_issues: ["x".repeat(400)],
      }),
    ).toEqual({
      questionsAsked: ["[0:05] Asked for license."],
      answersGiven: [],
      possibleIssues: ["x".repeat(300)],
    });
    expect(() => interpretSummary({ questions_asked: "no" })).toThrow(
      /questions_asked/,
    );
    expect(() => interpretSummary(null)).toThrow();
  });

  it("calls the model in JSON mode, and skips it when nothing was transcribed", async () => {
    const calls: Record<string, unknown>[] = [];
    const run = async (
      _model: string,
      inputs: Record<string, unknown>,
    ): Promise<unknown> => {
      calls.push(inputs);
      return {
        response:
          '{"questions_asked":["[0:00] License?"],"answers_given":[],"possible_issues":[]}',
      };
    };
    const line = {
      seq: 0,
      tStartMs: 0,
      speaker: "officer" as const,
      text: "License?",
    };
    expect((await writeSummary(run, "m", [line])).questionsAsked).toEqual([
      "[0:00] License?",
    ]);
    expect(calls[0]?.response_format).toMatchObject({ type: "json_schema" });
    await writeSummary(run, "m", [{ ...line, text: NOT_TRANSCRIBED }]);
    expect(calls).toHaveLength(1);
  });
});
