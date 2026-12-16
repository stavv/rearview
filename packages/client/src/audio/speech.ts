import type { Utterance } from "../recording/alerts";

/*
 * On-device text-to-speech into the earbud. The voice is picked on the Coaching voice screen
 * (`#/settings/voice`), which nothing links to while the web app never speaks; it is kept on
 * the device.
 */

const VOICE_KEY = "rearview.voiceURI";
const RATE_KEY = "rearview.speechRate";
const QUIET_VOLUME = 0.5;

export const SPEECH_RATES = [
  { label: "Slower", rate: 0.85 },
  { label: "Normal", rate: 1 },
  { label: "Faster", rate: 1.15 },
] as const;
const DEFAULT_RATE = 1;

export function speechSupported(): boolean {
  return "speechSynthesis" in window;
}

export function voices(): SpeechSynthesisVoice[] {
  return speechSupported() ? speechSynthesis.getVoices() : [];
}

/** The device's English voices, the ones offered on the Coaching voice screen. */
export function englishVoices(): SpeechSynthesisVoice[] {
  return voices().filter((voice) => voice.lang.toLowerCase().startsWith("en"));
}

/** The chosen voice, if it is still on this device. */
export function selectedVoice(): SpeechSynthesisVoice | undefined {
  const uri = selectedVoiceUri();
  return uri ? voices().find((voice) => voice.voiceURI === uri) : undefined;
}

/** Voices load asynchronously in some browsers. Returns an unsubscribe function. */
export function onVoicesChanged(listener: () => void): () => void {
  if (!speechSupported()) return () => undefined;
  speechSynthesis.addEventListener("voiceschanged", listener);
  return () => speechSynthesis.removeEventListener("voiceschanged", listener);
}

export function selectedVoiceUri(): string | null {
  return localStorage.getItem(VOICE_KEY);
}

export function selectVoice(voiceUri: string | null): void {
  if (voiceUri) localStorage.setItem(VOICE_KEY, voiceUri);
  else localStorage.removeItem(VOICE_KEY);
}

/** Forgets the chosen voice and speed (the account was deleted). */
export function clearSpeechSettings(): void {
  localStorage.removeItem(VOICE_KEY);
  localStorage.removeItem(RATE_KEY);
}

export function selectedRate(): number {
  const stored = Number(localStorage.getItem(RATE_KEY));
  return SPEECH_RATES.some((option) => option.rate === stored)
    ? stored
    : DEFAULT_RATE;
}

export function selectRate(rate: number): void {
  localStorage.setItem(RATE_KEY, String(rate));
}

export function isSpeaking(): boolean {
  return speechSupported() && speechSynthesis.speaking;
}

/**
 * Queues a line. Lines are never cut off: a coaching line waits for the one before it.
 */
export function speak(line: Utterance): void {
  if (!speechSupported()) {
    console.warn("Speech output is not supported; not spoken:", line.text);
    return;
  }
  const utterance = new SpeechSynthesisUtterance(line.text);
  const voice = selectedVoice();
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = selectedRate();
  utterance.volume = line.quiet ? QUIET_VOLUME : 1;
  utterance.onerror = (event) => {
    console.error("Speech failed:", event.error, line.text);
  };
  speechSynthesis.speak(utterance);
}

/** Cuts off anything playing or queued (used before the voice sample). */
export function cancelSpeech(): void {
  if (speechSupported()) speechSynthesis.cancel();
}

/**
 * iOS Safari only allows speech that starts inside a user gesture. Speaking a silent line
 * during the Start tap unlocks the later lines, which start after awaits.
 */
export function unlockSpeech(): void {
  if (!speechSupported()) return;
  const silent = new SpeechSynthesisUtterance(" ");
  silent.volume = 0;
  speechSynthesis.speak(silent);
}
