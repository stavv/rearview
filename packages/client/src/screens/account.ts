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

/**
 * The name to show: the display name, else the email, else "Signed in". An empty string counts
 * as missing (Firebase can return "" for either).
 */
export function profileName(user: Pick<User, "displayName" | "email">): {
  name: string;
  isEmail: boolean;
} {
  if (user.displayName) return { name: user.displayName, isEmail: false };
  if (user.email) return { name: user.email, isEmail: true };
  return { name: "Signed in", isEmail: false };
}

/** Initials, name, and the email the user signed in with. */
function profileCard(user: User): HTMLElement {
  const { name, isEmail } = profileName(user);
  const detail = user.email ? `${user.email} · Google` : "Google";
  return h(
    "div",
    { class: "card profile" },
    h(
      "span",
      { class: "avatar", "aria-hidden": "true" },
      initials(name, isEmail),
    ),
    h(
      "div",
      { class: "profile-text" },
      h("span", { class: "profile-name" }, name),
      h("span", { class: "muted" }, detail),
    ),
  );
}

/** "Ada Lovelace" → "AL"; the email "ada@example.com" → "A". Words with no letter are skipped. */
export function initials(name: string, isEmail: boolean): string {
  const letters = name
    .split(isEmail ? /[@.]+/ : /\s+/)
    .map(firstLetter)
    .filter((letter) => letter !== "");
  const first = letters[0] ?? "";
  const last = isEmail ? "" : (letters[1] ?? "");
  return `${first}${last}`.toUpperCase();
}

/**
 * The word's first letter or emoji, as a whole code point (no half surrogate pair), so
 * "(@ada)" gives "a".
 */
function firstLetter(word: string): string {
  return (
    Array.from(word).find((char) =>
      /\p{L}|\p{Extended_Pictographic}/u.test(char),
    ) ?? ""
  );
}
