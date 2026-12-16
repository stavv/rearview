import type { SummaryLine } from "@rearview/shared";
import { clock } from "../lib/clock";

export const OVERVIEW_PROMPT = `You write an overview of a police traffic stop for the driver's lawyer. The conversation is in numbered lines, each with its time and speaker.
List items in time order. Each item has a kind, the number of the line it refers to, and one short, neutral sentence:
- "question": something the officer asked or requested.
- "answer": what the driver said in reply. Put it right after its question.
- "issue": a moment a lawyer may want to review (for example a search, a long wait, a refused request, an order with no reason given). No legal conclusions.
Use only the conversation. Speakers marked "unattributed" are unknown: never guess who spoke.
Example answer: {"items":[{"kind":"question","line":0,"text":"The officer asked for license and registration."},{"kind":"answer","line":1,"text":"The driver handed them over."}]}
If nothing fits, answer {"items":[]}.
Answer with the JSON object only.`;

export function buildOverviewMessages(
  lines: SummaryLine[],
): { role: "system" | "user"; content: string }[] {
  const conversation = lines
    .map(
      (line, i) =>
        `[${i}] (${clock(line.startMs)}) [${line.speaker}] ${line.text}`,
    )
    .join("\n");
  return [
    { role: "system", content: OVERVIEW_PROMPT },
    { role: "user", content: `CONVERSATION:\n${conversation}` },
  ];
}
