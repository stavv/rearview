import type { EncounterSummary, OverviewItem } from "@rearview/shared";
import { formatClock, h, ICONS, icon } from "../../ui/dom";
import { KIND_LABELS } from "./labels";

export function overviewPanel(
  summary: EncounterSummary,
  playFrom: (ms: number) => void,
): HTMLElement {
  if (!summary.written) {
    return h(
      "div",
      { class: "panel" },
      h(
        "p",
        { class: "panel-note" },
        "Overview not available. The log is complete.",
      ),
    );
  }
  const list = h("div", { class: "overview" });
  if (summary.overview.length === 0) {
    list.append(h("p", { class: "panel-note" }, "Nothing to show."));
  }
  for (const item of summary.overview) {
    list.append(overviewCard(item, () => playFrom(item.tMs)));
  }
  return h("div", { class: "panel" }, list);
}

function overviewCard(
  item: OverviewItem,
  playFromHere: () => void,
): HTMLButtonElement {
  const kind = KIND_LABELS[item.kind];
  const time = formatClock(item.tMs);
  const card = h(
    "button",
    {
      class: `overview-item kind-${item.kind}`,
      type: "button",
      "aria-label": `${kind} at ${time}, play from here: ${item.text}`,
    },
    h(
      "span",
      { class: "overview-body" },
      h("span", { class: "overview-kind" }, kind),
      h("span", { class: "overview-text" }, item.text),
    ),
    h("span", { class: "chip" }, icon(ICONS.play), time),
  );
  card.addEventListener("click", playFromHere);
  return card;
}
