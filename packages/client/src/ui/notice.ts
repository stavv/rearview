import { h } from "./dom";

export interface NoticeDialog {
  el: HTMLDialogElement;
  open(): void;
}

/** A modal that tells the user something; one OK button closes it. */
export function noticeDialog(title: string, text: string): NoticeDialog {
  const ok = h("button", { class: "primary", type: "button" }, "OK");
  const titleId = `notice-${crypto.randomUUID()}`;
  const el = h(
    "dialog",
    { class: "card confirm", role: "alertdialog", "aria-labelledby": titleId },
    h("h2", { class: "dialog-title", id: titleId }, title),
    h("p", { class: "muted" }, text),
    h("div", { class: "row" }, ok),
  );
  ok.addEventListener("click", () => el.close());
  return { el, open: () => el.showModal() };
}
