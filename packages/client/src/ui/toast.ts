import { h } from "./dom";

const TOAST_MS = 6_000;
const MAX_TOASTS = 4;

export interface ToastContent {
  text: string;
  /** A second, smaller line (a citation or a failure reason). */
  detail: string | null;
  /** Shown dimmer, like the quiet lines that were spoken softly. */
  quiet: boolean;
}

let region: HTMLElement | null = null;

/** One stack for the whole app, so a line still shows while the screen changes. */
function toastRegion(): HTMLElement {
  if (region === null) {
    region = h("div", {
      class: "toasts",
      role: "status",
      "aria-live": "polite",
    });
    document.body.append(region);
  }
  return region;
}

/** Shows a message at the bottom of the screen for a few seconds; the newest is on top. */
export function showToast({ text, detail, quiet }: ToastContent): void {
  const stack = toastRegion();
  const toast = h(
    "div",
    { class: quiet ? "toast quiet" : "toast" },
    h("p", { class: "toast-text" }, text),
    detail === null ? null : h("p", { class: "toast-detail" }, detail),
  );
  stack.prepend(toast);
  while (stack.children.length > MAX_TOASTS) stack.lastElementChild?.remove();
  setTimeout(() => toast.remove(), TOAST_MS);
}
