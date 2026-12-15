import type { StopListItem } from "@rearview/shared";
import { routes } from "../../router";
import { formatDateTime, h, ICONS, icon } from "../../ui/dom";
import { statusLabel } from "./status-label";

export function stopRow(
  stop: StopListItem,
  openMenu: (stop: StopListItem) => void,
): HTMLElement {
  const label = statusLabel(stop);
  const date = formatDateTime(new Date(stop.startedAt));
  const more = h(
    "button",
    {
      class: "icon-button stop-more",
      type: "button",
      "aria-label": `More options for the stop on ${date}`,
    },
    icon(ICONS.more),
  );
  more.addEventListener("click", () => openMenu(stop));
  return h(
    "div",
    { class: "card stop-row" },
    h(
      "a",
      { class: "row-link", href: routes.summary(stop.encounterId) },
      h(
        "span",
        { class: "stack" },
        h("span", {}, date),
        h(
          "span",
          { class: `pill ${stop.summaryReady ? "ok" : "wait"}` },
          label,
        ),
      ),
    ),
    more,
  );
}
