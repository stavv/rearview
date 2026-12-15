import type { CoachMessage, DegradedReason, Speaker } from "@rearview/shared";
import { type CorpusSection, citationOf } from "./corpus";

/**
 * Universal safe lines: safety advice that needs no law behind it. When no corpus section
 * covers a turn, these are the only lines the LLM may choose, by ID; it never writes them.
 */
export const SAFE_LINES = {
  calm: "Stay calm, keep your hands visible, and avoid sudden moves.",
  no_resist:
    "Don't physically resist, even if something seems wrong. A lawyer can challenge it later.",
  short_answers: "Speak slowly and politely, and keep your answers short.",
} as const;

export type SafeLineId = keyof typeof SAFE_LINES;

const SAFE_LINE_IDS = Object.keys(SAFE_LINES).filter(
  (id): id is SafeLineId => id in SAFE_LINES,
);

export interface PastTurn {
  speaker: Speaker;
  text: string;
}

export interface CoachRequest {
  /** Earlier turns, oldest first, for context and speaker labels. */
  recentTurns: PastTurn[];
  turnText: string;
  /** Corpus sections the lookup found for this turn; possibly none. */
  sections: CorpusSection[];
}

export interface CoachDecision {
  /** Who spoke the turn; `unattributed` when the model can't tell. */
  speaker: Speaker;
  /** What to say into the earbud, or null to stay silent. */
  line: CoachMessage | null;
}

/** The per-turn LLM call. Tests pass a fake. */
export type Coach = (request: CoachRequest) => Promise<CoachDecision>;

/** A coaching call failed; `reason` is what the client is told. */
export class CoachFailure extends Error {
  constructor(
    readonly reason: Extract<
      DegradedReason,
      "quota" | "llm_timeout" | "llm_failed"
    >,
    message: string,
  ) {
    super(message);
    this.name = "CoachFailure";
  }
}

const SPEAKERS: readonly Speaker[] = ["user", "officer", "unattributed"];
const MAX_SENTENCES = 2;

export const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    speaker: { type: "string", enum: SPEAKERS },
    coaching: { type: "string", enum: ["none", "section", "safe_line"] },
    section_id: { type: "string" },
    safe_line_id: { type: "string", enum: SAFE_LINE_IDS },
    text: { type: "string" },
  },
  required: ["speaker", "coaching"],
} as const;

export const SYSTEM_PROMPT = `You privately coach a driver during a police traffic stop in New York City, through one earbud.
You speak only to the driver, never to the officer. You give legal information, not legal advice.

For the NEW TURN, answer in JSON:
- "speaker": "officer" or "user" (the driver), only when the words make it clear; otherwise "unattributed". Never guess.
- "coaching": "none" when the driver needs no help right now (most turns).
  "section" when one of the SECTIONS below directly answers what the driver faces: set "section_id" to it and "text" to at most two short, calm sentences the driver can act on or say, based only on that section.
  "safe_line" when the driver needs calming but no section applies: set "safe_line_id" to one of: ${SAFE_LINE_IDS.join(", ")}.
Rules: use only the SECTIONS for law; never invent or recall other law. Safety first: stay calm, hands visible, never physically resist; challenge things later through a lawyer. Never suggest arguing with the officer.`;

function formatTurns(turns: PastTurn[]): string {
  return turns.length === 0
    ? "(none)"
    : turns.map((t) => `[${t.speaker}] ${t.text}`).join("\n");
}

function formatSections(sections: CorpusSection[]): string {
  return sections.length === 0
    ? "(none)"
    : sections
        .map((s) => `[${s.id}] ${s.title} (${s.level}, ${s.source}): ${s.text}`)
        .join("\n");
}

export function buildMessages(
  request: CoachRequest,
): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `EARLIER TURNS:\n${formatTurns(request.recentTurns)}\n\nSECTIONS:\n${formatSections(request.sections)}\n\nNEW TURN:\n${request.turnText}`,
    },
  ];
}

/** The first `max` sentences of `text`. */
export function firstSentences(
  text: string,
  max: number = MAX_SENTENCES,
): string {
  const sentences = text.trim().split(/(?<=[.!?])\s+/);
  return sentences.slice(0, max).join(" ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the model's JSON against the request. Anything off is a failure, never a guess. */
export function interpretResponse(
  value: unknown,
  sections: CorpusSection[],
): CoachDecision {
  if (!isRecord(value))
    throw new CoachFailure("llm_failed", "response is not an object");
  const speaker = SPEAKERS.find((s) => s === value.speaker);
  if (speaker === undefined)
    throw new CoachFailure(
      "llm_failed",
      `bad speaker ${String(value.speaker)}`,
    );
  switch (value.coaching) {
    case "none":
      return { speaker, line: null };
    case "safe_line": {
      const id = SAFE_LINE_IDS.find((s) => s === value.safe_line_id);
      if (id === undefined)
        throw new CoachFailure("llm_failed", "unknown safe_line_id");
      return {
        speaker,
        line: { type: "coach", text: SAFE_LINES[id], citation: null },
      };
    }
    case "section": {
      const section = sections.find((s) => s.id === value.section_id);
      if (section === undefined) {
        throw new CoachFailure(
          "llm_failed",
          `section_id ${String(value.section_id)} was not offered`,
        );
      }
      const text =
        typeof value.text === "string" ? firstSentences(value.text) : "";
      if (text === "")
        throw new CoachFailure("llm_failed", "section line has no text");
      return {
        speaker,
        line: { type: "coach", text, citation: citationOf(section) },
      };
    }
    default:
      throw new CoachFailure(
        "llm_failed",
        `bad coaching ${String(value.coaching)}`,
      );
  }
}

/** Maps a Workers AI error to what the client is told (codes from the Workers AI errors page). */
export function classifyAiError(error: unknown): CoachFailure {
  if (error instanceof CoachFailure) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/\b3036\b|neurons/i.test(message))
    return new CoachFailure("quota", message);
  if (/\b300[78]\b|timeout|timed out/i.test(message))
    return new CoachFailure("llm_timeout", message);
  return new CoachFailure("llm_failed", message);
}

/** A coaching line is useless after the moment passed, so a slow call is abandoned. */
export const COACH_TIMEOUT_MS = 8000;

/** `Ai.run` with a plain model string; its output is treated as untrusted. */
export type RunModel = (
  model: string,
  inputs: Record<string, unknown>,
) => Promise<unknown>;

/**
 * Workers AI with JSON mode. `model` is a plain string because the dev model ID isn't in the
 * generated model list; the output is treated as untrusted either way.
 */
export function workersAiCoach(
  run: RunModel,
  model: string,
  timeoutMs: number = COACH_TIMEOUT_MS,
): Coach {
  return async (request) => {
    let timer: number | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(new CoachFailure("llm_timeout", "coaching call timed out")),
        timeoutMs,
      );
    });
    try {
      const output: unknown = await Promise.race([
        run(model, {
          messages: buildMessages(request),
          response_format: {
            type: "json_schema",
            json_schema: RESPONSE_SCHEMA,
          },
          max_tokens: 200,
          temperature: 0.2,
        }),
        timeout,
      ]);
      return interpretResponse(responseBody(output), request.sections);
    } catch (error) {
      throw classifyAiError(error);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** JSON mode returns `response` as an object per the docs; the generated types say string. Accept both. */
export function responseBody(output: unknown): unknown {
  if (!isRecord(output))
    throw new CoachFailure("llm_failed", "output is not an object");
  const response = output.response;
  if (typeof response !== "string") return response;
  try {
    return JSON.parse(response);
  } catch {
    throw new CoachFailure("llm_failed", "response is not JSON");
  }
}
