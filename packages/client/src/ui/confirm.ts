import { h } from "./dom";

export interface ConfirmOptions {
  title: string;
  text: string;
  confirmLabel: string;
  /** Runs on the confirm tap. Rejects with the message to show; the dialog then stays open. */
  onConfirm(): Promise<void>;
}

export interface ConfirmDialog {
  el: HTMLDialogElement;
  open(): void;
}

/** A modal that asks before something that can't be undone. */
export function confirmDialog({
  title,
  text,
  confirmLabel,
  onConfirm,
}: ConfirmOptions): ConfirmDialog {
  const cancel = h("button", { class: "secondary", type: "button" }, "Cancel");
  const confirm = h(
    "button",
    { class: "danger filled", type: "button" },
    confirmLabel,
  );
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const titleId = `confirm-${crypto.randomUUID()}`;
  const el = h(
    "dialog",
    { class: "card confirm", role: "alertdialog", "aria-labelledby": titleId },
    h("h2", { class: "dialog-title", id: titleId }, title),
    h("p", { class: "muted" }, text),
    error,
    h("div", { class: "row" }, cancel, confirm),
  );

  const setBusy = (busy: boolean) => {
    cancel.disabled = busy;
    confirm.disabled = busy;
  };
  cancel.addEventListener("click", () => el.close());
  // Escape must not close the dialog while the delete is running.
  el.addEventListener("cancel", (event) => {
    if (confirm.disabled) event.preventDefault();
  });
  confirm.addEventListener("click", () => {
    setBusy(true);
    error.hidden = true;
    onConfirm()
      .then(() => {
        el.close();
      })
      .catch((cause: unknown) => {
        error.textContent =
          cause instanceof Error ? cause.message : "Something went wrong.";
        error.hidden = false;
      })
      .finally(() => setBusy(false));
  });

  return {
    el,
    open: () => {
      error.hidden = true;
      el.showModal();
    },
  };
}
