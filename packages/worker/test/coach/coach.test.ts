import { describe, expect, it } from "vitest";
import { CoachFailure, classifyAiError } from "../../src/coach/errors";
import {
  buildMessages,
  responseSchema,
  SYSTEM_PROMPT,
} from "../../src/coach/prompt";
import {
  firstSentences,
  interpretResponse,
  responseBody,
} from "../../src/coach/response";
import { workersAiCoach } from "../../src/coach/workers-ai-coach";
import { loadCorpus } from "../../src/corpus/load";
import { parseCorpus } from "../../src/corpus/parse";
import { retrieve } from "../../src/corpus/retrieve";
import { TEST_CORPUS } from "../fixtures/corpus";

const sections = TEST_CORPUS.sections.slice(0, 2);

describe("interpretResponse", () => {
  it("stays silent on none", () => {
    expect(
      interpretResponse({ speaker: "officer", coaching: "none" }, sections),
    ).toEqual({
      speaker: "officer",
      line: null,
    });
  });

  it("stays silent on a section answer without a section ID", () => {
    expect(
      interpretResponse(
        { speaker: "user", coaching: "section", text: "Stay calm." },
        sections,
      ),
    ).toEqual({ speaker: "user", line: null });
    expect(
      interpretResponse(
        {
          speaker: "user",
          coaching: "section",
          section_id: null,
          text: "Stay calm.",
        },
        sections,
      ),
    ).toEqual({ speaker: "user", line: null });
  });

  it("cites an offered section and keeps at most two sentences", () => {
    const decision = interpretResponse(
      {
        speaker: "officer",
        coaching: "section",
        section_id: "consent-search",
        text: "You can say you don't consent. Stay calm. Third sentence.",
      },
      sections,
    );
    expect(decision.line).toEqual({
      type: "coach",
      text: "You can say you don't consent. Stay calm.",
      citation: {
        sectionId: "consent-search",
        level: "federal",
        source: "Test v. Example (fixture)",
      },
    });
  });

  it.each([
    [
      "a section that wasn't offered",
      {
        speaker: "officer",
        coaching: "section",
        section_id: "trunk-only",
        text: "x.",
      },
    ],
    [
      "a section line without text",
      { speaker: "officer", coaching: "section", section_id: "documents" },
    ],
    [
      "a safe line (no longer offered)",
      { speaker: "user", coaching: "safe_line", safe_line_id: "calm" },
    ],
    ["an unknown speaker", { speaker: "passenger", coaching: "none" }],
    ["an unknown coaching kind", { speaker: "user", coaching: "maybe" }],
    ["a non-object", "none"],
  ])("rejects %s", (_name, value) => {
    expect(() => interpretResponse(value, sections)).toThrow(CoachFailure);
  });
});

describe("prompt and helpers", () => {
  it("forbids coaching resistance or arguing, and keeps general reminders out of lines", () => {
    expect(SYSTEM_PROMPT).toContain(
      "Never suggest resisting or arguing with the officer",
    );
    expect(SYSTEM_PROMPT).toContain("challenged later through a lawyer");
    expect(SYSTEM_PROMPT).toContain("Don't add general reminders");
  });

  it("puts earlier turns, sections and the new turn in the user message", () => {
    const [system, user] = buildMessages({
      recentTurns: [
        { speaker: "officer", text: "Do you know why I stopped you?" },
      ],
      turnText: "Can I look in your trunk?",
      sections,
    });
    expect(system?.role).toBe("system");
    expect(user?.content).toContain("[officer] Do you know why I stopped you?");
    expect(user?.content).toContain(
      "[consent-search] Searching the car (federal, Test v. Example (fixture))",
    );
    expect(user?.content).toContain("NEW TURN:\nCan I look in your trunk?");
  });

  it("offers only silence when no section was found", () => {
    expect(responseSchema([]).properties).toEqual({
      speaker: { type: "string", enum: ["user", "officer", "unattributed"] },
      coaching: { type: "string", enum: ["none"] },
    });
  });

  it("offers only the found sections' IDs", () => {
    const schema = responseSchema(sections);
    expect(schema.properties.coaching.enum).toEqual(["none", "section"]);
    expect(
      "section_id" in schema.properties && schema.properties.section_id.enum,
    ).toEqual(sections.map((s) => s.id));
  });

  it("limits sentences", () => {
    expect(firstSentences("One. Two! Three?")).toBe("One. Two!");
    expect(firstSentences("No end")).toBe("No end");
  });

  it("counts the AI Gateway's spending cap as quota, and nothing that merely says 429", () => {
    expect(
      classifyAiError(
        new Error(
          'AiError: {"success":false,"error":{"message":"Spending limit exceeded"}}',
        ),
      ).reason,
    ).toBe("quota");
    for (const message of [
      "403: Access denied by policy",
      "upstream returned 429 bytes",
      "Too Many Requests",
    ]) {
      expect(classifyAiError(new Error(message)).reason).toBe("llm_failed");
    }
  });

  it("classifies Workers AI errors", () => {
    expect(
      classifyAiError(
        new Error(
          "3036: Account limited: daily free allocation of 10,000 neurons",
        ),
      ).reason,
    ).toBe("quota");
    expect(classifyAiError(new Error("3007: Timeout")).reason).toBe(
      "llm_timeout",
    );
    expect(classifyAiError(new Error("JSON Mode couldn't be met")).reason).toBe(
      "llm_failed",
    );
  });

  it("accepts response as an object or a JSON string", () => {
    expect(responseBody({ response: { a: 1 } })).toEqual({ a: 1 });
    expect(responseBody({ response: '{"a":1}' })).toEqual({ a: 1 });
    expect(() => responseBody({ response: "not json" })).toThrow(CoachFailure);
    expect(() => responseBody("text")).toThrow(CoachFailure);
  });
});

describe("workersAiCoach", () => {
  const request = {
    recentTurns: [],
    turnText: "Can I search the car?",
    sections,
  };

  it("calls the model in JSON mode and interprets the answer", async () => {
    const calls: { model: string; inputs: Record<string, unknown> }[] = [];
    const coach = workersAiCoach(async (model, inputs) => {
      calls.push({ model, inputs });
      return { response: { speaker: "officer", coaching: "none" } };
    }, "test-model");
    expect(await coach(request)).toEqual({ speaker: "officer", line: null });
    expect(calls[0]?.model).toBe("test-model");
    expect(calls[0]?.inputs.response_format).toEqual({
      type: "json_schema",
      json_schema: responseSchema(sections),
    });
  });

  it("times out a slow call", async () => {
    const coach = workersAiCoach(() => new Promise(() => {}), "m", 10);
    await expect(coach(request)).rejects.toMatchObject({
      reason: "llm_timeout",
    });
  });

  it("reports a quota error as quota", async () => {
    const coach = workersAiCoach(async () => {
      throw new Error("3036: Account limited");
    }, "m");
    await expect(coach(request)).rejects.toMatchObject({ reason: "quota" });
  });
});

describe("corpus", () => {
  it("ranks sections by matching tags, whole words only", () => {
    expect(
      retrieve(TEST_CORPUS, "Can I look inside your trunk?").map((s) => s.id),
    ).toEqual(["consent-search", "trunk-only"]);
    expect(retrieve(TEST_CORPUS, "I'm doing research")).toEqual([]);
    expect(
      retrieve(
        TEST_CORPUS,
        "License, registration and insurance please",
        1,
      ).map((s) => s.id),
    ).toEqual(["documents"]);
  });

  it("validates corpus files", () => {
    expect(parseCorpus(TEST_CORPUS).ok).toBe(true);
    expect(parseCorpus({ jurisdiction: "x" }).ok).toBe(false);
    const duplicate = {
      ...TEST_CORPUS,
      sections: [...TEST_CORPUS.sections, TEST_CORPUS.sections[0]],
    };
    expect(parseCorpus(duplicate)).toEqual({
      ok: false,
      error: "duplicate section id consent-search",
    });
    const noTags = {
      jurisdiction: "x",
      sections: [{ ...TEST_CORPUS.sections[0], tags: [] }],
    };
    expect(parseCorpus(noTags).ok).toBe(false);
    const badLevel = {
      jurisdiction: "x",
      sections: [{ ...TEST_CORPUS.sections[0], level: "county" }],
    };
    expect(parseCorpus(badLevel).ok).toBe(false);
  });

  it("loads the bundled jurisdiction", () => {
    expect(loadCorpus().jurisdiction).toBe("us-ny-nyc");
  });
});
