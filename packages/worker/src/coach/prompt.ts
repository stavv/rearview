import type { CorpusSection } from "../corpus/types";
import { SPEAKERS } from "./response";
import { SAFE_LINE_IDS } from "./safe-lines";
import type { CoachRequest, PastTurn } from "./types";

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
