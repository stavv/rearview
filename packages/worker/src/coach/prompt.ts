import type { CorpusSection } from "../corpus/types";
import { SPEAKERS } from "./response";
import type { CoachRequest, PastTurn } from "./types";

/**
 * JSON mode schema for one turn. "section" is offered only with sections to cite, and only
 * their IDs, so the model can't pick a section that wasn't offered.
 */
export function responseSchema(sections: CorpusSection[]) {
  const speaker = { type: "string", enum: SPEAKERS };
  if (sections.length === 0) {
    return {
      type: "object",
      properties: { speaker, coaching: { type: "string", enum: ["none"] } },
      required: ["speaker", "coaching"],
    } as const;
  }
  return {
    type: "object",
    properties: {
      speaker,
      coaching: { type: "string", enum: ["none", "section"] },
      section_id: { type: "string", enum: sections.map((s) => s.id) },
      text: { type: "string" },
    },
    required: ["speaker", "coaching"],
  } as const;
}

export const SYSTEM_PROMPT = `You privately coach a driver during a police traffic stop in New York City, through one earbud.
You speak only to the driver, never to the officer. You give legal information, not legal advice.

For the NEW TURN, answer in JSON:
- "speaker": "officer" or "user" (the driver), only when the words make it clear; otherwise "unattributed". Never guess.
- "coaching": "none" when the driver needs no help right now (most turns), and always when no SECTIONS are given.
  "section" only when one of the SECTIONS below directly answers what the driver faces: set "section_id" to it and "text" to at most two short, calm sentences the driver can act on or say, based only on that section.
Rules: use only the SECTIONS for law; never invent or recall other law. Never suggest resisting or arguing with the officer; an unlawful search is challenged later through a lawyer. Don't add general reminders like "stay calm" or "keep your hands visible": the app gives those separately.`;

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
