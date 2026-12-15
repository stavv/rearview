import type { StopListItem } from "@rearview/shared";
import { formatDateTime, h, ICONS, icon } from "../../ui/dom";

export interface StopOptions {
  el: HTMLDialogElement;
  open(stop: StopListItem): void;
}

/** The bottom sheet behind a stop's ⋮ button: Share (not built yet) and Delete stop. */
export function stopOptions(
  onDelete: (stop: StopListItem) => void,
): StopOptions {
  let selected: StopListItem | null = null;
  const date = h("p", { class: "muted small sheet-label" });
  const deleteButton = h(
    "button",
    { class: "sheet-item danger-text", type: "button" },
    icon(ICONS.trash),
    h("span", {}, "Delete stop"),
  );
  const el = h(
    "dialog",
    { class: "sheet", "aria-label": "Stop options" },
    h("div", { class: "sheet-handle", "aria-hidden": "true" }),
    date,
    // Sharing is planned; shown so the place for it is clear.
    h(
      "button",
      { class: "sheet-item", type: "button", disabled: true },
      icon(ICONS.share),
      h("span", { class: "grow" }, "Share"),
      h("span", { class: "small" }, "Coming soon"),
    ),
    deleteButton,
  );
  el.addEventListener("click", (event) => {
    const point = { x: event.clientX, y: event.clientY };
    if (isBackdropTap(event.target === el, point, el.getBoundingClientRect()))
      el.close();
  });
  deleteButton.addEventListener("click", () => {
    el.close();
    if (selected !== null) onDelete(selected);
  });
  return {
    el,
    open: (stop) => {
      selected = stop;
      date.textContent = formatDateTime(new Date(stop.startedAt));
      el.showModal();
    },
  };
}

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * True for a tap on the dimmed backdrop. A tap on the sheet's own padding also targets the
 * dialog element, so the point is checked against the sheet's box.
 */
export function isBackdropTap(
  targetIsDialog: boolean,
  point: { x: number; y: number },
  box: Box,
): boolean {
  if (!targetIsDialog) return false;
  return (
    point.x < box.left ||
    point.x > box.right ||
    point.y < box.top ||
    point.y > box.bottom
  );
}
