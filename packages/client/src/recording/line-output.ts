import type { CoachMessage, DegradedReason } from "@rearview/shared";
import type { ToastContent } from "../ui/toast";
import type { Utterance } from "./alerts";

/*
 * Where lines go during a stop. The web app never speaks while recording: on iOS, any speech
 * mutes the microphone and the rest of the stop is lost. So every line, Rearview's own and
 * the coach's, is shown on screen and logged instead. A coaching voice needs a native app.
 */

/** Always true in the web app; the Settings switch can't turn it off. */
export const COACHING_ON_SCREEN = true;

/** A line Rearview says on its own (start, heartbeat, connection). */
export function appLine(line: Utterance): ToastContent {
  return { text: line.text, detail: null, quiet: line.quiet };
}

/** A coaching line from the server, with the source it was based on. */
export function coachLine(message: CoachMessage): ToastContent {
  const { citation } = message;
  return {
    text: message.text,
    detail: citation === null ? null : `${citation.source} (${citation.level})`,
    quiet: false,
  };
}

/** The safe line for a failure, with the reason, so a failure is visible while testing. */
export function degradedLine(
  line: Utterance,
  reason: DegradedReason,
): ToastContent {
  return { text: line.text, detail: `Reason: ${reason}`, quiet: false };
}

/** One console line per shown line: time, text, then the detail if any. */
export function logEntry(line: ToastContent, at: Date): string {
  const time = at.toISOString().slice(11, 19);
  const detail = line.detail === null ? "" : ` [${line.detail}]`;
  return `Line ${time}: ${line.text}${detail}`;
}
