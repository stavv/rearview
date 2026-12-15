import type { User } from "firebase/auth";
import { onVoicesChanged, selectedVoice } from "../audio/speech";
import { JURISDICTION } from "../jurisdiction";
import { routes } from "../router";
import { isStandalone } from "../standalone";
import { confirmDialog } from "../ui/confirm";
import { h, header, ICONS, icon, type Screen } from "../ui/dom";

export interface AccountProps {
  user: User;
  onSignOut(): Promise<void>;
  /** Rejects with the message to show. */
  onDeleteAccount(): Promise<void>;
}

export function accountScreen({
  user,
  onSignOut,
  onDeleteAccount,
}: AccountProps): Screen {
  const voiceName = h("span", { class: "muted" });
  const showVoice = () => {
    voiceName.textContent = selectedVoice()?.name ?? "Device voice";
  };
  showVoice();
  const unsubscribe = onVoicesChanged(showVoice);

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
        h(
          "a",
          { class: "row row-link", href: routes.voice },
          h("span", {}, "Coaching voice"),
          h("span", { class: "row-end" }, voiceName, icon(ICONS.chevron)),
        ),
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
    ),
    dispose: unsubscribe,
  };
}

function row(label: string, value: string): HTMLElement {
  return h(
    "div",
    { class: "row" },
    h("span", {}, label),
    h("span", { class: "muted" }, value),
  );
}
