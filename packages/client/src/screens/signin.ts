import { FirebaseError } from "firebase/app";
import { JURISDICTION } from "../jurisdiction";
import { disclaimer, h, type Screen } from "../ui/dom";

/** Closing the popup is the user's choice, not an error to show. */
const SILENT_CODES = new Set([
  "auth/popup-closed-by-user",
  "auth/cancelled-popup-request",
]);

export function signInScreen(onSignIn: () => Promise<void>): Screen {
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const button = h(
    "button",
    { class: "primary big", type: "button" },
    "Sign in with Google",
  );
  button.addEventListener("click", () => {
    button.disabled = true;
    error.hidden = true;
    onSignIn()
      .catch((cause: unknown) => {
        if (cause instanceof FirebaseError && SILENT_CODES.has(cause.code)) {
          return;
        }
        console.error("Sign-in failed", cause);
        error.textContent =
          "Sign-in didn't work. Check your connection and try again.";
        error.hidden = false;
      })
      .finally(() => {
        button.disabled = false;
      });
  });

  return {
    el: h(
      "section",
      { class: "screen center" },
      h("h1", { class: "brand" }, "Rearview"),
      h(
        "p",
        { class: "lead" },
        `A calm, private coach in your ear during a traffic stop in ${JURISDICTION.name}.`,
      ),
      button,
      error,
      h(
        "p",
        { class: "muted" },
        "Sign in once. Your stops are kept with your Google account.",
      ),
      disclaimer(),
    ),
  };
}

export function messageScreen(title: string, ...lines: string[]): Screen {
  return {
    el: h(
      "section",
      { class: "screen center" },
      h("h1", { class: "brand" }, title),
      ...lines.map((line) => h("p", { class: "muted" }, line)),
    ),
  };
}
