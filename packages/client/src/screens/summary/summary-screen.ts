import type { EncounterSummary } from "@rearview/shared";
import type { Api } from "../../api/api";
import type { ContinuousPlayer } from "../../audio/playback/continuous-player";
import { routes } from "../../router";
import { h, ICONS, icon, type Screen } from "../../ui/dom";
import { logPanel } from "./log-panel";
import { overviewPanel } from "./overview-panel";
import { tabBar } from "./tab-bar";

/**
 * Two tabs. Log: the conversation as a music player, the line being heard highlighted like
 * lyrics, Rearview's coaching lines in between. Overview: questions, answers and possible issues
 * in time order; tapping one plays the Log from that moment.
 */
export function summaryScreen(api: Api, encounterId: string): Screen {
  const body = h(
    "div",
    { class: "summary-body" },
    h("p", { class: "muted" }, "Loading…"),
  );
  let player: ContinuousPlayer | null = null;
  let disposed = false;

  const showMessage = (
    text: string,
    action: string,
    onClick: () => void,
  ): void => {
    const button = h("button", { class: "secondary", type: "button" }, action);
    button.addEventListener("click", onClick);
    body.replaceChildren(
      h("div", { class: "summary-message" }, h("p", {}, text), button),
    );
  };

  const load = (): void => {
    body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    api
      .getSummary(encounterId)
      .then((summary) => {
        if (disposed) return;
        if (summary === null) {
          showMessage(
            "The summary isn't ready yet. It usually takes a minute after the stop ends.",
            "Check again",
            load,
          );
          return;
        }
        player?.dispose();
        const rendered = renderSummary(summary, api);
        player = rendered.player;
        body.replaceChildren(...rendered.elements);
      })
      .catch((error: unknown) => {
        console.error("Could not load the summary", error);
        if (!disposed)
          showMessage("Couldn't load the summary.", "Try again", load);
      });
  };
  load();

  return {
    el: h(
      "section",
      { class: "screen summary-screen" },
      h(
        "header",
        { class: "summary-header" },
        h(
          "a",
          { class: "icon-button", href: routes.stops, "aria-label": "Back" },
          icon(ICONS.back),
        ),
        h("h1", {}, "Summary"),
        h("span", { class: "header-spacer", "aria-hidden": "true" }),
      ),
      body,
    ),
    dispose: () => {
      disposed = true;
      player?.dispose();
    },
  };
}

function renderSummary(
  summary: EncounterSummary,
  api: Api,
): { elements: HTMLElement[]; player: ContinuousPlayer | null } {
  const log = logPanel(summary, api);
  const tabs = tabBar(log.el, overviewPanel(summary, playFromOverview));

  function playFromOverview(ms: number): void {
    tabs.show("log");
    log.playFrom(ms);
  }

  const elements: HTMLElement[] = [];
  if (summary.partial) {
    elements.push(
      h(
        "p",
        { class: "muted" },
        "Interrupted. This covers only the audio that reached the server.",
      ),
    );
  }
  elements.push(...tabs.elements);
  return { elements, player: log.player };
}
