import type { User } from "firebase/auth";
import { routes } from "../router";
import { confirmDialog } from "../ui/confirm";
import { h, header, type Screen } from "../ui/dom";

/** Who you are: the Google account, sign-out and deletion. App settings live in Settings. */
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
      profileCard(user),
      h("div", { class: "stack-lg screen-end" }, signOut, error, deleteAccount),
      confirm.el,
    ),
  };
}

/** Initials, name, and the email the user signed in with. */
function profileCard(user: User): HTMLElement {
  const name = user.displayName ?? user.email ?? "Signed in";
  const detail = user.email === null ? "Google" : `${user.email} · Google`;
  return h(
    "div",
    { class: "card profile" },
    h("span", { class: "avatar", "aria-hidden": "true" }, initials(name)),
    h(
      "div",
      { class: "profile-text" },
      h("span", { class: "profile-name" }, name),
      h("span", { class: "muted" }, detail),
    ),
  );
}

/** "Ada Lovelace" → "AL"; "ada@example.com" → "A". */
export function initials(name: string): string {
  const words = name.split(/[\s@.]+/).filter(Boolean);
  const first = firstChar(words[0]);
  const last = name.includes("@") ? "" : firstChar(words[1]);
  return `${first}${last}`.toUpperCase();
}

/** Whole code point, so a name starting with an emoji doesn't give half a surrogate pair. */
function firstChar(word: string | undefined): string {
  return Array.from(word ?? "")[0] ?? "";
}
