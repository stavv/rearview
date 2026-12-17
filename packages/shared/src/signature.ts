/*
 * The voice signature: the user reads one fixed phrase once, on this phone. The summary puts
 * the recording in front of the stop's audio, so the speaker-separating model can find the
 * user's voice. The client shows the phrase and the server checks a recording against it.
 */

/**
 * The same for everyone, shown as short lines read one at a time, with a Next tap after each. About 15–25 s;
 * harmless if an officer overhears it.
 */
export const SIGNATURE_LINES: readonly string[] = [
  "This is my voice for Rearview.",
  "I am on my way home.",
  "My hands stay on the wheel.",
  "I speak slowly and clearly.",
  "Every trip ends safely.",
];

/** The whole phrase, as the server checks it. */
export const SIGNATURE_PHRASE = SIGNATURE_LINES.join(" ");

/** Shorter recordings can't hold the whole phrase. */
export const SIGNATURE_MIN_MS = 6000;

/** The client stops recording here; the server refuses anything longer. Room for slow readers tapping Next. */
export const SIGNATURE_MAX_MS = 45_000;

/**
 * accepted: the phrase was heard. unclear: too few of its words were heard.
 * quiet: too short, or too little sound to check.
 */
export type SignatureCheck = "accepted" | "unclear" | "quiet";

/** Answer of POST apiPaths.signatureCheck(). */
export interface SignatureCheckResponse {
  result: SignatureCheck;
}
