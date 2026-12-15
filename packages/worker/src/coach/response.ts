import type { Speaker } from "@rearview/shared";
import { citationOf } from "../corpus/citation";
import type { CorpusSection } from "../corpus/types";
import { isRecord } from "../lib/guards";
import { CoachFailure } from "./errors";
import { SAFE_LINE_IDS, SAFE_LINES } from "./safe-lines";
import type { CoachDecision } from "./types";

export const SPEAKERS: readonly Speaker[] = ["user", "officer", "unattributed"];

const MAX_SENTENCES = 2;

/** The first `max` sentences of `text`. */
export function firstSentences(
  text: string,
  max: number = MAX_SENTENCES,
): string {
  const sentences = text.trim().split(/(?<=[.!?])\s+/);
  return sentences.slice(0, max).join(" ");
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
