import type {
  CoachingLine,
  EncounterSummary,
  OverviewItem,
  OverviewKind,
  Speaker,
  SummaryLine,
} from "@rearview/shared";
import type { Api } from "../api";
import { formatClock, h, ICONS, icon, type Screen } from "../dom";
import {
  activeLineIndex,
  ContinuousPlayer,
  type PlayerState,
  playableWindows,
  transcriptItems,
} from "../playback";
import { routes } from "../router";

/** The server's text for audio that is stored but wasn't transcribed. */
const NOT_TRANSCRIBED = "[audio not transcribed]";

const SPEAKER_LABELS: Record<Speaker, string> = {
  officer: "Officer",
  user: "You",
  unattributed: "Not sure who",
};

const KIND_LABELS: Record<OverviewKind, string> = {
  question: "Question",
  answer: "Answer",
  issue: "Issue",
};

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

type TabName = "log" | "overview";

function tabBar(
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

function logPanel(
  summary: EncounterSummary,
  api: Api,
): {
  el: HTMLElement;
  player: ContinuousPlayer | null;
  playFrom: (ms: number) => void;
} {
  const { timeline } = summary;
  const windows = playableWindows(summary.audio, timeline);
  if (timeline.length === 0 && summary.coaching.length === 0) {
    return {
      el: h(
        "div",
        { class: "panel" },
        h("p", { class: "muted" }, "No speech was transcribed."),
      ),
      player: null,
      playFrom: () => {},
    };
  }

  const rows: HTMLButtonElement[] = [];
  const controls = playerControls();
  let highlighted: HTMLButtonElement | null = null;

  const highlight = (row: HTMLButtonElement | null): void => {
    if (row === highlighted) return;
    highlighted?.classList.remove("playing");
    highlighted?.removeAttribute("aria-current");
    highlighted = row;
    if (row === null) return;
    row.classList.add("playing");
    row.setAttribute("aria-current", "true");
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    row.scrollIntoView({
      block: "center",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  };

  const player = new ContinuousPlayer(api, summary.encounterId, windows, {
    onState: (state) => {
      controls.setState(state);
      if (state === "ended") {
        controls.setTime(player.totalMs);
        highlight(null);
      }
    },
    onTime: (ms) => {
      controls.setTime(ms);
      const index = activeLineIndex(timeline, ms);
      highlight(index === null ? null : (rows[index] ?? null));
    },
  });
  controls.setTotal(player.totalMs);
  controls.toggle.disabled = windows.length === 0;
  controls.toggle.addEventListener("click", () => player.toggle());

  const transcript = h("div", { class: "transcript" });
  for (const item of transcriptItems(timeline, summary.coaching)) {
    if (item.kind === "coach") {
      transcript.append(coachRow(item.line));
      continue;
    }
    const { startMs } = item.line;
    const row = spokenRow(item.line, () => player.playFrom(startMs));
    rows[item.index] = row;
    transcript.append(row);
  }

  return {
    el: h("div", { class: "panel" }, legend(), transcript, controls.el),
    player,
    playFrom: (ms) => player.playFrom(ms),
  };
}

function overviewPanel(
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

function legend(): HTMLElement {
  const entry = (who: string, label: string): HTMLElement =>
    h(
      "span",
      { class: `legend-item who-${who}` },
      h("span", { class: "dot", "aria-hidden": "true" }),
      label,
    );
  return h(
    "div",
    { class: "legend" },
    entry("officer", "Officer"),
    entry("user", "You"),
    entry("rearview", "Rearview"),
    entry("unattributed", "Not sure who"),
  );
}

function spokenRow(
  line: SummaryLine,
  playFromHere: () => void,
): HTMLButtonElement {
  const who = SPEAKER_LABELS[line.speaker];
  const time = formatClock(line.startMs);
  const row = h(
    "button",
    {
      class: `line who-${line.speaker}`,
      type: "button",
      "aria-label": `${who} at ${time}. Play from here.`,
    },
    h("span", { class: "label" }, `${who} · ${time}`),
    line.text === NOT_TRANSCRIBED
      ? h(
          "span",
          { class: "text untranscribed" },
          "Not transcribed. Play to listen.",
        )
      : h("span", { class: "text" }, line.text),
  );
  row.addEventListener("click", playFromHere);
  return row;
}

/** What Rearview said into the earbud. Not tappable: it has no audio of its own. */
function coachRow(line: CoachingLine): HTMLElement {
  return h(
    "div",
    { class: "coach-line" },
    icon(ICONS.earbud),
    h(
      "div",
      { class: "stack" },
      h(
        "span",
        { class: "label" },
        `Rearview to you · ${formatClock(line.tMs)}`,
      ),
      h("span", { class: "coach-text" }, line.text),
      line.citation === null
        ? null
        : h(
            "span",
            { class: "coach-source" },
            `Based on ${line.citation.source}`,
          ),
    ),
  );
}

interface PlayerControls {
  el: HTMLElement;
  toggle: HTMLButtonElement;
  setState: (state: PlayerState) => void;
  setTime: (ms: number) => void;
  setTotal: (ms: number) => void;
}

function playerControls(): PlayerControls {
  const fill = h("div", { class: "fill" });
  const elapsed = h("span", {}, "0:00");
  const total = h("span", {}, "0:00");
  const error = h(
    "p",
    { class: "error", hidden: true, role: "status" },
    "Couldn't load the audio. Tap play to try again.",
  );
  const toggle = h(
    "button",
    { class: "play-pause", type: "button", "aria-label": "Play" },
    icon(ICONS.play),
  );
  let totalMs = 0;
  let elapsedMs = 0;

  const draw = (): void => {
    elapsed.textContent = formatClock(elapsedMs);
    const share = totalMs <= 0 ? 0 : Math.min(1, elapsedMs / totalMs);
    fill.style.width = `${share * 100}%`;
  };

  return {
    el: h(
      "div",
      { class: "summary-player" },
      error,
      h(
        "div",
        { class: "progress" },
        h("div", { class: "bar-track" }, fill),
        h("div", { class: "times" }, elapsed, total),
      ),
      toggle,
    ),
    toggle,
    setState: (state) => {
      const showPause = state === "playing" || state === "loading";
      toggle.replaceChildren(icon(showPause ? ICONS.pause : ICONS.play));
      toggle.setAttribute("aria-label", showPause ? "Pause" : "Play");
      error.hidden = state !== "error";
    },
    setTime: (ms) => {
      elapsedMs = ms;
      draw();
    },
    setTotal: (ms) => {
      totalMs = ms;
      total.textContent = formatClock(ms);
      draw();
    },
  };
}
