import { JURISDICTION } from "../jurisdiction";
import { isCovertMode, setCovertMode } from "../recording/covert-mode";
import { COACHING_ON_SCREEN } from "../recording/line-output";
import { routes } from "../router";
import type { VoiceSignature } from "../signature/signature-store";
import { isStandalone } from "../standalone";
import { h, header, ICONS, icon, type Screen } from "../ui/dom";
import { noticeDialog } from "../ui/notice";

/*
 * How the app works, apart from Account (who you are). "This phone" groups what is kept only
 * on this device.
 */

export interface SettingsProps {
  /** This phone's voice signature, if one is recorded. */
  signature: VoiceSignature | null;
}

export function settingsScreen({ signature }: SettingsProps): Screen {
  const onScreen = coachingOnScreenRow();
  return {
    el: h(
      "section",
      { class: "screen" },
      header("Settings", routes.home),
      group("Coaching", covertModeRow(), onScreen.row),
      group(
        "This phone",
        signatureRow(signature),
        isStandalone()
          ? row("On Home Screen", "Yes", "ok")
          : row("On Home Screen", "No"),
      ),
      group("Where", row("Jurisdiction", JURISDICTION.name)),
      h(
        "p",
        { class: "muted small" },
        `Rules for ${JURISDICTION.scenario.toLowerCase()} from ${JURISDICTION.levels}.`,
      ),
      onScreen.dialog,
    ),
  };
}

/** A labelled card of rows. */
function group(label: string, ...rows: HTMLElement[]): HTMLElement {
  return h(
    "div",
    { class: "settings-group" },
    h("h2", { class: "group-label" }, label),
    h("div", { class: "card rows" }, ...rows),
  );
}

/** What the "Covert mode" setting does, for the hint under the switch. */
export function covertHint(on: boolean): string {
  return on
    ? "Stop looks like a music player. Lines show as short notes."
    : "Latest line shows in big text until the next one.";
}

/** The "Covert mode" switch, saved on the device; the hint says what each setting does. */
function covertModeRow(): HTMLElement {
  const on = isCovertMode(localStorage);
  const hint = h("span", { class: "muted small" }, covertHint(on));
  const toggle = h("input", {
    type: "checkbox",
    role: "switch",
    class: "switch",
    id: "covert-mode",
    checked: on,
  });
  toggle.addEventListener("change", () => {
    setCovertMode(localStorage, toggle.checked);
    hint.textContent = covertHint(toggle.checked);
  });
  return h(
    "label",
    { class: "row", for: "covert-mode" },
    h("span", { class: "row-label" }, h("span", {}, "Covert mode"), hint),
    toggle,
  );
}

/**
 * The "Coaching on screen" switch. It is on and stays on in the web app: turning it off is
 * refused with a short notice. Why: speaking would cut off the microphone (see line-output.ts
 * and the README's Limitations).
 */
function coachingOnScreenRow(): {
  row: HTMLElement;
  dialog: HTMLDialogElement;
} {
  const notice = noticeDialog(
    "Coaching voice is not available in the web app",
    "For now, coaching shows on screen.",
  );
  const toggle = h("input", {
    type: "checkbox",
    role: "switch",
    class: "switch",
    id: "coaching-on-screen",
    checked: COACHING_ON_SCREEN,
  });
  toggle.addEventListener("change", () => {
    if (toggle.checked) return;
    toggle.checked = true;
    notice.open();
  });
  const row = h(
    "label",
    { class: "row", for: "coaching-on-screen" },
    h("span", {}, "Coaching on screen"),
    toggle,
  );
  return { row, dialog: notice.el };
}

/** Opens the voice signature screen; says whether one is recorded on this phone. */
function signatureRow(signature: VoiceSignature | null): HTMLElement {
  const value =
    signature === null
      ? "Not recorded"
      : `Recorded ${new Date(signature.recordedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  return h(
    "a",
    { class: "row", href: routes.settingsSignature },
    h("span", {}, "Voice signature"),
    h("span", { class: "row-end" }, value, icon(ICONS.chevron)),
  );
}

function row(label: string, value: string, tone?: "ok"): HTMLElement {
  return h(
    "div",
    { class: "row" },
    h("span", {}, label),
    h("span", { class: tone === "ok" ? "ok-text" : "muted" }, value),
  );
}
