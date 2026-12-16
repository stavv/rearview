/*
 * The voice signature: the user reads one fixed phrase once, on this phone. The summary puts
 * the recording in front of the stop's audio, so the speaker-separating model can find the
 * user's voice. The client shows the phrase and the server checks a recording against it.
 */

/** The same for everyone. About 15 s read aloud; harmless if an officer overhears it. */
export const SIGNATURE_PHRASE =
  "I am recording my voice for Rearview. When I drive, I keep both hands on the wheel and stay calm. I speak slowly and clearly, and I listen before I answer. Every trip ends safely at home.";

/** Shorter recordings can't hold the whole phrase. */
export const SIGNATURE_MIN_MS = 6000;

/** The client stops recording here; the server refuses anything longer. */
export const SIGNATURE_MAX_MS = 30_000;

/**
 * accepted: the phrase was heard. unclear: too few of its words were heard.
 * quiet: too short, or too little sound to check.
 */
export type SignatureCheck = "accepted" | "unclear" | "quiet";

/** Answer of POST apiPaths.signatureCheck(). */
export interface SignatureCheckResponse {
  result: SignatureCheck;
}
