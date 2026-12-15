import { h } from "../../ui/dom";

type TabName = "log" | "overview";

export function tabBar(
  logEl: HTMLElement,
  overviewEl: HTMLElement,
): { elements: HTMLElement[]; show: (tab: TabName) => void } {
  const panels: Record<TabName, HTMLElement> = {
    log: logEl,
    overview: overviewEl,
  };
  const buttons: Record<TabName, HTMLButtonElement> = {
    log: h(
      "button",
      { class: "tab", type: "button", role: "tab", id: "tab-log" },
      "Log",
    ),
    overview: h(
      "button",
      { class: "tab", type: "button", role: "tab", id: "tab-overview" },
      "Overview",
    ),
  };
  const show = (tab: TabName): void => {
    for (const name of ["log", "overview"] as const) {
      const selected = name === tab;
      buttons[name].setAttribute("aria-selected", String(selected));
      buttons[name].tabIndex = selected ? 0 : -1;
      panels[name].hidden = !selected;
    }
  };
  for (const name of ["log", "overview"] as const) {
    panels[name].setAttribute("role", "tabpanel");
    panels[name].setAttribute("aria-labelledby", `tab-${name}`);
    buttons[name].addEventListener("click", () => show(name));
  }
  show("log");
  return {
    elements: [
      h(
        "div",
        { class: "tabs", role: "tablist", "aria-label": "Summary views" },
        buttons.log,
        buttons.overview,
      ),
      logEl,
      overviewEl,
    ],
    show,
  };
}
