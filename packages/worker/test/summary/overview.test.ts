import type { SummaryLine } from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { clock } from "../../src/lib/clock";
import { interpretOverview, writeOverview } from "../../src/summary/overview";
import { buildOverviewMessages } from "../../src/summary/overview-prompt";
import { NOT_TRANSCRIBED } from "../../src/summary/types";

const lines: SummaryLine[] = [
  { startMs: 0, endMs: 2000, speaker: "officer", text: "License, please." },
  { startMs: 4000, endMs: 5000, speaker: "user", text: "Here you go." },
  { startMs: 65_000, endMs: 67_000, speaker: "officer", text: "Step out." },
];

describe("overview prompt and output", () => {
  it("numbers the lines with clock times and speakers", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(65_400)).toBe("1:05");
    const [, user] = buildOverviewMessages(lines);
    expect(user?.content).toBe(
      "CONVERSATION:\n[0] (0:00) [officer] License, please.\n[1] (0:04) [user] Here you go.\n[2] (1:05) [officer] Step out.",
    );
  });

  it("takes each item's time from the line it names, and drops bad items", () => {
    expect(
      interpretOverview(
        {
          items: [
            { kind: "issue", line: 2, text: " No reason given. " },
            { kind: "question", line: 0, text: "Asked for license." },
            { kind: "answer", line: 1, text: "x".repeat(400) },
            { kind: "question", line: 9, text: "No such line." },
            { kind: "verdict", line: 0, text: "Unknown kind." },
            { kind: "issue", line: 1.5, text: "Not a line number." },
            { kind: "issue", line: 0, text: "  " },
            "not an object",
          ],
        },
        lines,
      ),
    ).toEqual([
      { kind: "question", text: "Asked for license.", tMs: 0 },
      { kind: "answer", text: "x".repeat(300), tMs: 4000 },
      { kind: "issue", text: "No reason given.", tMs: 65_000 },
    ]);
    expect(() => interpretOverview({ items: "no" }, lines)).toThrow(/items/);
    expect(() => interpretOverview(null, lines)).toThrow();
  });

  it("calls the model without JSON mode, and skips it when nothing was transcribed", async () => {
    const calls: Record<string, unknown>[] = [];
    const run = async (
      _model: string,
      inputs: Record<string, unknown>,
    ): Promise<unknown> => {
      calls.push(inputs);
      return {
        response: '{"items":[{"kind":"question","line":0,"text":"License?"}]}',
      };
    };
    expect(await writeOverview(run, "m", lines)).toEqual([
      { kind: "question", text: "License?", tMs: 0 },
    ]);
    // JSON mode made Llama 3.3 answer {"items":[]}; the prompt shows the format instead.
    expect(calls[0]?.response_format).toBeUndefined();
    const silent = lines.map((line) => ({ ...line, text: NOT_TRANSCRIBED }));
    expect(await writeOverview(run, "m", silent)).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("reads a reply in a code fence or already parsed", async () => {
    const reply = '{"items":[{"kind":"issue","line":2,"text":"Ordered out."}]}';
    const expected = [{ kind: "issue", text: "Ordered out.", tMs: 65_000 }];
    for (const response of [
      `\`\`\`json\n${reply}\n\`\`\``,
      JSON.parse(reply),
    ]) {
      expect(
        await writeOverview(async () => ({ response }), "m", lines),
      ).toEqual(expected);
    }
  });

  it("shows the answer format in the prompt", () => {
    expect(buildOverviewMessages(lines)[0]?.content).toContain(
      'Example answer: {"items":[',
    );
  });
});
