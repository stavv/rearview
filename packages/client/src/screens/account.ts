import type { User } from "firebase/auth";
import { JURISDICTION } from "../jurisdiction";
import { isCovertMode, setCovertMode } from "../recording/covert-mode";
import { COACHING_ON_SCREEN } from "../recording/line-output";
import { routes } from "../router";
import type { VoiceSignature } from "../signature/signature-store";
import { isStandalone } from "../standalone";
import { confirmDialog } from "../ui/confirm";
import { h, header, ICONS, icon, type Screen } from "../ui/dom";
import { noticeDialog } from "../ui/notice";

export interface AccountProps {
  user: User;
  /** This phone's voice signature, if one is recorded. */
  signature: VoiceSignature | null;
  onSignOut(): Promise<void>;
  /** Rejects with the message to show. */
  onDeleteAccount(): Promise<void>;
}

export function accountScreen({
  user,
  signature,
  onSignOut,
  onDeleteAccount,
}: AccountProps): Screen {
  const signOut = h(
    "button",
    { class: "secondary wide", type: "button" },
    "Sign out",
  );
  const error = h("p", { class: "error", role: "alert", hidden: true });
  signOut.addEventListener("click", () => {
    signOut.disabled = true;
    onSignOut().catch((cause: unknown) => {
      console.error("Sign-out failed", cause);
      error.textContent = "Sign-out didn't work. Try again.";
      error.hidden = false;
      signOut.disabled = false;
    });
  });

  const onScreen = coachingOnScreenRow();

  const confirm = confirmDialog({
    title: "Delete your account?",
    text: "All your stops, with their audio, logs and overviews, will be deleted for good. Google asks you to sign in once more to confirm. This can't be undone.",
    confirmLabel: "Delete",
    onConfirm: onDeleteAccount,
  });
  const deleteAccount = h(
    "button",
    { class: "danger plain wide", type: "button" },
    "Delete account and all stops",
  );
  deleteAccount.addEventListener("click", () => confirm.open());

  return {
    el: h(
      "section",
      { class: "screen" },
      header("Account", routes.home),
      h(
        "div",
        { class: "card rows" },
        row("Google account", user.email ?? user.displayName ?? "Signed in"),
        signatureRow(signature),
        covertModeRow(),
        onScreen.row,
        row("Jurisdiction", JURISDICTION.name),
        row("On Home Screen", isStandalone() ? "Yes" : "No"),
      ),
      h(
        "p",
        { class: "muted small" },
        `Rules for ${JURISDICTION.scenario.toLowerCase()} from ${JURISDICTION.levels}.`,
      ),
      h("div", { class: "stack-lg screen-end" }, signOut, error, deleteAccount),
      confirm.el,
      onScreen.dialog,
    ),
  };
}

const COVERT_HINT = {
  on: "Stop looks like a music player. Lines show as short notes.",
  off: "Latest line shows in big text until the next one.",
};

/** The "Covert mode" switch, saved on the device; the hint says what each setting does. */
function covertModeRow(): HTMLElement {
  const on = isCovertMode(localStorage);
  const hint = h(
    "span",
    { class: "muted small" },
    on ? COVERT_HINT.on : COVERT_HINT.off,
  );
  const toggle = h("input", {
    type: "checkbox",
    role: "switch",
    class: "switch",
    id: "covert-mode",
    checked: on,
  });
  toggle.addEventListener("change", () => {
    setCovertMode(localStorage, toggle.checked);
    hint.textContent = toggle.checked ? COVERT_HINT.on : COVERT_HINT.off;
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
    { class: "row", href: routes.accountSignature },
    h("span", {}, "Voice signature"),
    h("span", { class: "row-end" }, value, icon(ICONS.chevron)),
  );
}

function row(label: string, value: string): HTMLElement {
  return h(
    "div",
    { class: "row" },
    h("span", {}, label),
    h("span", { class: "muted" }, value),
  );
}
