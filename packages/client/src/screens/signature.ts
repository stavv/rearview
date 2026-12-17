import { SIGNATURE_LINES, type SignatureCheck } from "@rearview/shared";
import { ApiError } from "../api/api";
import { VoiceRecorder } from "../audio/voice-recorder";
import { routes } from "../router";
import type { VoiceSignature } from "../signature/signature-store";
import { h, header, type Screen } from "../ui/dom";

/*
 * Records the voice signature: the user reads a few fixed lines, one at a time, tapping Next
 * after each; the server checks the recording holds them, and only then is it saved on this phone. Opened in setup (after sign-in, or from the
 * locked Home) or from Settings, where an old signature stays until a new one is saved.
 */

export interface SignatureProps {
  mode: "setup" | "settings";
  /** The signature already on this phone, if any. */
  existing: VoiceSignature | null;
  /** Asks the server; rejects when it can't be reached or fails (ApiError 429: daily AI limit). */
  check(wav: Uint8Array<ArrayBuffer>): Promise<SignatureCheck>;
  /** Saves an accepted recording on this phone. */
  save(wav: Uint8Array<ArrayBuffer>): Promise<void>;
}

type Failure = "unclear" | "quiet" | "offline" | "limit";

/** The server couldn't judge the recording, so it is kept for "Try again". */
const isKept = (failure: Failure | null): boolean =>
  failure === "offline" || failure === "limit";

type State =
  | { kind: "intro" }
  | { kind: "recording" }
  | { kind: "checking" }
  | { kind: "saved" }
  | { kind: "failed"; failure: Failure };

/** The main button while recording: Next, then Done on the last line, which ends the recording. */
export function nextLabel(line: number, lineCount: number): "Next" | "Done" {
  return line >= lineCount - 1 ? "Done" : "Next";
}

const FAILURES: Record<Failure, { title: string; text: string }> = {
  unclear: {
    title: "We couldn’t hear the whole phrase",
    text: "Try again in a quiet place.",
  },
  quiet: {
    title: "Too short or too quiet",
    text: "Hold the phone close and read the whole phrase.",
  },
  // Offline, or the server is busy or at its limit: nothing is wrong with the recording. It is
  // kept only while this screen is open (Try again re-sends it); Later drops it.
  offline: {
    title: "Couldn’t check your recording",
    text: "Try again in a moment, or later.",
  },
  limit: {
    title: "Couldn’t check your recording",
    text: "Try again in a moment, or later.",
  },
};

/** Bar heights relative to the level, so the meter looks like a voice, not a block. */
const BAR_SHAPE = [0.55, 0.8, 1, 0.8, 0.55];

/** "15 Dec 2026" */
export function formatRecordedDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function signatureScreen({
  mode,
  existing,
  check,
  save,
}: SignatureProps): Screen {
  let recorder: VoiceRecorder | null = null;
  let recordStartedAt = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** The last recording, kept so "Try again" can re-check it after a network failure. */
  let lastWav: Uint8Array<ArrayBuffer> | null = null;
  let disposed = false;
  /** The line being read while recording. */
  let line = 0;

  const why = h(
    "p",
    { class: "sig-why", hidden: true },
    "The summary finds this voice in the stop’s audio and marks it as you. It stays on this phone. A copy goes with each stop and is deleted with it.",
  );
  const whyButton = h(
    "button",
    { class: "link-button", type: "button", "aria-expanded": "false" },
    "Why?",
  );
  whyButton.addEventListener("click", () => {
    why.hidden = !why.hidden;
    whyButton.setAttribute("aria-expanded", String(!why.hidden));
  });
  const intro = h(
    "p",
    { class: "sig-intro" },
    "Read 5 short lines out loud, one at a time. Tap Next after each. It helps the summary tell your voice from the officer’s. ",
    whyButton,
  );

  const status = existing === null ? null : statusCard(existing);
  // Before recording: all lines, so the user knows what is coming.
  const phrase = h(
    "div",
    { class: "sig-phrase" },
    ...SIGNATURE_LINES.map((text) => h("p", { class: "sig-line" }, text)),
  );

  // While recording: one line at a time, with progress.
  const dots = SIGNATURE_LINES.map(() => h("span", { class: "sig-dot" }));
  const stepLabel = h("span", { class: "sig-step" });
  const sentence = h("p", { class: "sig-sentence", "aria-live": "polite" });
  const prompter = h(
    "div",
    { class: "sig-prompter" },
    h(
      "div",
      { class: "sig-progress" },
      h("span", { class: "sig-dots", "aria-hidden": "true" }, ...dots),
      stepLabel,
    ),
    sentence,
  );

  function showLine(): void {
    sentence.textContent = SIGNATURE_LINES[line] ?? "";
    stepLabel.textContent = `${line + 1} of ${SIGNATURE_LINES.length}`;
    for (const [k, dot] of dots.entries()) {
      dot.classList.toggle("is-done", k < line);
      dot.classList.toggle("is-current", k === line);
    }
    const label = nextLabel(line, SIGNATURE_LINES.length);
    nextButton.textContent = label;
    nextButton.setAttribute(
      "aria-label",
      label === "Done" ? "Done, stop recording" : "Next line",
    );
    // Hidden from view but kept in place, so Next doesn't move on the first line.
    backButton.style.visibility = line === 0 ? "hidden" : "visible";
  }

  // Stage: the middle of the screen; announced to screen readers.
  const bars = BAR_SHAPE.map(() => h("span", { class: "sig-bar" }));
  const elapsed = h("span", {}, "0:00");
  const recording = h(
    "div",
    { class: "sig-recording" },
    h("div", { class: "sig-bars", "aria-hidden": "true" }, ...bars),
    h(
      "span",
      { class: "sig-rec-label" },
      h("span", { class: "sig-rec-dot" }),
      // One flex item, so the gap sits only after the dot.
      h("span", {}, "Recording · ", elapsed),
    ),
  );
  const checking = h(
    "div",
    { class: "sig-checking" },
    h("span", { class: "sig-spinner", "aria-hidden": "true" }),
    h("span", { class: "sig-checking-label" }, "Checking…"),
  );
  const resultIcon = h("span", {
    class: "sig-result-icon",
    "aria-hidden": "true",
  });
  const resultTitle = h("span", { class: "sig-result-title" });
  const resultText = h("span", { class: "sig-result-text" });
  const result = h(
    "div",
    { class: "sig-result" },
    resultIcon,
    resultTitle,
    resultText,
  );
  const stage = h(
    "div",
    { class: "sig-stage", role: "status", "aria-live": "polite" },
    recording,
    checking,
    result,
  );

  // Actions at the bottom.
  const recordButton = h(
    "button",
    { class: "sig-round sig-mic", type: "button" },
    micIcon(),
  );
  const recordCaption = h("span", { class: "sig-caption" });
  const recordGroup = h(
    "div",
    { class: "sig-round-group" },
    recordButton,
    recordCaption,
  );
  const nextButton = h(
    "button",
    { class: "primary wide sig-next", type: "button" },
    "Next",
  );
  const backButton = h(
    "button",
    {
      class: "link-button sig-back",
      type: "button",
      "aria-label": "Back to the previous line",
    },
    "‹ Back",
  );
  const readingActions = h(
    "div",
    { class: "sig-reading-actions" },
    nextButton,
    backButton,
  );
  const doneLink = h(
    "a",
    {
      class: "primary wide sig-done",
      href: mode === "settings" ? routes.settings : routes.home,
    },
    mode === "settings" ? "Done" : "Continue",
  );
  const retryCheck = h(
    "button",
    { class: "primary wide", type: "button" },
    "Try again",
  );
  const later = h(
    "a",
    {
      class: "secondary wide",
      href: mode === "settings" ? routes.settings : routes.home,
    },
    "Later",
  );
  const offlineActions = h("div", { class: "stack-lg" }, retryCheck, later);
  const keepNote = h(
    "p",
    { class: "sig-note" },
    "Your current signature stays until the new one is saved.",
  );
  const error = h("p", { class: "error", role: "alert", hidden: true });

  function show(state: State): void {
    const failed = state.kind === "failed" ? state.failure : null;
    const canRecord =
      state.kind === "intro" || (failed !== null && !isKept(failed));
    intro.hidden = state.kind !== "intro";
    if (state.kind !== "intro") why.hidden = true;
    if (status !== null) status.el.hidden = state.kind !== "intro";
    phrase.hidden = !canRecord;
    prompter.hidden = state.kind !== "recording";
    recording.hidden = state.kind !== "recording";
    checking.hidden = state.kind !== "checking";
    result.hidden = state.kind !== "saved" && failed === null;
    recordGroup.hidden = !canRecord;
    readingActions.hidden = state.kind !== "recording";
    doneLink.hidden = state.kind !== "saved";
    offlineActions.hidden = !isKept(failed);
    keepNote.hidden = !(existing !== null && state.kind === "intro");

    const label =
      state.kind === "intro"
        ? existing === null
          ? "Record"
          : "Record again"
        : "Try again";
    recordCaption.textContent = label;
    recordButton.setAttribute("aria-label", label);
    recordButton.disabled = false;

    if (state.kind === "saved") {
      result.className = "sig-result ok";
      resultIcon.textContent = "✓";
      resultTitle.textContent = "Voice signature saved";
      resultText.textContent =
        existing === null
          ? "You can start a stop now."
          : "It replaced your old one.";
    } else if (failed !== null) {
      result.className = isKept(failed) ? "sig-result kept" : "sig-result bad";
      resultIcon.textContent = "!";
      resultTitle.textContent = FAILURES[failed].title;
      resultText.textContent = FAILURES[failed].text;
    }
  }

  function setLevel(level: number): void {
    for (const [i, bar] of bars.entries()) {
      const scale = 0.2 + 0.8 * level * (BAR_SHAPE[i] ?? 1);
      bar.style.transform = `scaleY(${scale.toFixed(2)})`;
    }
  }

  function stopTimer(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  recordButton.addEventListener("click", () => {
    // The audio context must start inside the tap.
    const context = VoiceRecorder.createContext();
    recordButton.disabled = true;
    error.hidden = true;
    VoiceRecorder.start(context, {
      onLevel: setLevel,
      onFull: () => {
        void finish();
      },
    })
      .then((started) => {
        if (disposed) {
          void started.cancel();
          return;
        }
        recorder = started;
        line = 0;
        showLine();
        recordStartedAt = Date.now();
        elapsed.textContent = "0:00";
        setLevel(0);
        timer = setInterval(() => {
          const seconds = Math.floor((Date.now() - recordStartedAt) / 1000);
          elapsed.textContent = `0:${String(seconds).padStart(2, "0")}`;
        }, 250);
        show({ kind: "recording" });
      })
      .catch((cause: unknown) => {
        console.error("Voice signature: the mic didn't open", cause);
        error.textContent =
          "Rearview can’t use the mic. Allow it for this site and try again.";
        error.hidden = false;
        recordButton.disabled = false;
      });
  });

  /** Never rejects: both the Done tap and a full recording call it without waiting. */
  async function finish(): Promise<void> {
    const current = recorder;
    if (current === null) return;
    recorder = null;
    stopTimer();
    let wav: Uint8Array<ArrayBuffer>;
    try {
      wav = await current.stop();
    } catch (cause) {
      console.error("Voice signature: stopping the recording failed", cause);
      if (disposed) return;
      error.textContent = "Recording failed. Try again.";
      error.hidden = false;
      show({ kind: "intro" });
      return;
    }
    lastWav = wav;
    await runCheck(wav);
  }

  async function runCheck(wav: Uint8Array<ArrayBuffer>): Promise<void> {
    show({ kind: "checking" });
    let verdict: SignatureCheck;
    try {
      verdict = await check(wav);
    } catch (cause) {
      console.error("Voice signature check failed", cause);
      const failure =
        cause instanceof ApiError && cause.status === 429 ? "limit" : "offline";
      if (!disposed) show({ kind: "failed", failure });
      return;
    }
    if (disposed) return;
    if (verdict !== "accepted") {
      show({ kind: "failed", failure: verdict });
      return;
    }
    try {
      await save(wav);
    } catch (cause) {
      console.error("Saving the voice signature failed", cause);
      error.textContent = "Couldn’t save it on this phone. Try again.";
      error.hidden = false;
      show({ kind: "intro" });
      return;
    }
    if (!disposed) show({ kind: "saved" });
  }

  nextButton.addEventListener("click", () => {
    if (line >= SIGNATURE_LINES.length - 1) {
      void finish();
      return;
    }
    line++;
    showLine();
  });
  backButton.addEventListener("click", () => {
    // Only the line shown goes back; the recording keeps going.
    if (line === 0) return;
    line--;
    showLine();
  });
  retryCheck.addEventListener("click", () => {
    if (lastWav !== null) void runCheck(lastWav);
  });

  show({ kind: "intro" });

  return {
    el: h(
      "section",
      { class: "screen signature" },
      header(
        "Voice signature",
        mode === "settings" ? routes.settings : undefined,
      ),
      intro,
      why,
      status?.el,
      phrase,
      prompter,
      stage,
      h(
        "div",
        { class: "sig-actions" },
        recordGroup,
        readingActions,
        doneLink,
        offlineActions,
        keepNote,
        error,
      ),
    ),
    dispose: () => {
      disposed = true;
      stopTimer();
      status?.dispose();
      const current = recorder;
      recorder = null;
      current?.cancel().catch((cause: unknown) => {
        console.error("Voice signature: closing the mic failed", cause);
      });
    },
  };
}

/** "Recorded · date · On this phone" with a Play button for the current signature. */
function statusCard(signature: VoiceSignature): {
  el: HTMLElement;
  dispose(): void;
} {
  const url = URL.createObjectURL(
    new Blob([signature.wav], { type: "audio/wav" }),
  );
  const audio = new Audio(url);
  const label = h("span", {}, "Play");
  const play = h(
    "button",
    {
      class: "sig-play",
      type: "button",
      "aria-label": "Play your voice signature",
    },
    h("span", { class: "sig-play-icon", "aria-hidden": "true" }, "▶"),
    label,
  );
  play.addEventListener("click", () => {
    if (!audio.paused) {
      audio.pause();
      audio.currentTime = 0;
      label.textContent = "Play";
      return;
    }
    label.textContent = "Playing";
    audio.play().catch((cause: unknown) => {
      console.error("Playing the voice signature failed", cause);
      label.textContent = "Play";
    });
  });
  audio.addEventListener("ended", () => {
    label.textContent = "Play";
  });
  return {
    el: h(
      "div",
      { class: "card sig-status" },
      h(
        "span",
        { class: "stack" },
        h("span", {}, "Recorded"),
        h(
          "span",
          { class: "muted small" },
          `${formatRecordedDate(signature.recordedAt)} · On this phone`,
        ),
      ),
      play,
    ),
    dispose: () => {
      audio.pause();
      URL.revokeObjectURL(url);
    },
  };
}

function micIcon(): HTMLElement {
  const span = h("span", { class: "icon sig-mic-icon", "aria-hidden": "true" });
  span.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  return span;
}
