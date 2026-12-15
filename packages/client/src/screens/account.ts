import type { User } from "firebase/auth";
import { h, header, ICONS, icon, type Screen } from "../dom";
import { JURISDICTION } from "../jurisdiction";
import { routes } from "../router";
import { onVoicesChanged, selectedVoice } from "../speech";
import { isStandalone } from "../standalone";

export interface AccountProps {
  user: User;
  onSignOut(): Promise<void>;
}

export function accountScreen({ user, onSignOut }: AccountProps): Screen {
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
      signOut,
      error,
      h(
        "div",
        { class: "stack" },
        h(
          "button",
          { class: "danger wide", type: "button", disabled: true },
          "Delete account",
        ),
        h("p", { class: "muted small center-text" }, "Coming soon"),
      ),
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
