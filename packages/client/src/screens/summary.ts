import type { EncounterSummary, Speaker, SummaryLine } from "@rearview/shared";
import type { Api } from "../api";
import {
  disclaimer,
  formatClock,
  h,
  header,
  ICONS,
  icon,
  type Screen,
} from "../dom";
import {
  activeLineSeq,
  ContinuousPlayer,
  type PlayerState,
  playbackSeqs,
} from "../playback";
import { routes } from "../router";

/** The server's text for a window whose audio is stored but wasn't transcribed. */
const NOT_TRANSCRIBED = "[audio not transcribed]";

const SPEAKER_LABELS: Record<Speaker, string> = {
  user: "You",
  officer: "Officer",
  unattributed: "Unattributed",
};

export function summaryScreen(api: Api, encounterId: string): Screen {
  const body = h(
    "div",
    { class: "stack-lg" },
    h("p", { class: "muted" }, "Loading…"),
  );
  let player: ContinuousPlayer | null = null;
  let disposed = false;

  const load = () => {
    body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    api
      .getSummary(encounterId)
      .then((summary) => {
        if (disposed) return;
        if (summary) {
          player?.dispose();
          const rendered = renderSummary(summary, api);
          player = rendered.player;
          body.replaceChildren(...rendered.elements);
          return;
        }
        const refresh = h(
          "button",
          { class: "secondary", type: "button" },
          "Check again",
        );
        refresh.addEventListener("click", load);
        body.replaceChildren(
          h(
            "p",
            {},
            "The summary isn't ready yet. It usually takes a minute after the stop ends.",
          ),
          refresh,
        );
      })
      .catch((error: unknown) => {
        console.error("Could not load the summary", error);
        if (disposed) return;
        const retry = h(
          "button",
          { class: "secondary", type: "button" },
          "Try again",
        );
        retry.addEventListener("click", load);
        body.replaceChildren(
          h("p", { class: "error" }, "Couldn't load the summary."),
          retry,
        );
      });
  };
  load();

  return {
    el: h(
      "section",
      { class: "screen" },
      header("Stop summary", routes.stops),
      body,
      disclaimer(),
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
  const timeline =
    summary.timeline.length === 0
      ? {
          el: h("p", { class: "muted" }, "No speech was transcribed."),
          player: null,
        }
      : timelineWithPlayer(summary, api);
  const elements = [
    summary.partial
      ? h(
          "p",
          { class: "banner" },
          "This stop was interrupted. The summary covers only the audio that reached the server.",
        )
      : null,
    summary.written
      ? null
      : h(
          "p",
          { class: "banner" },
          "The written summary isn't available. The timeline and audio are complete.",
        ),
    section("Timeline", timeline.el),
    ...(summary.written
      ? [
          listSection("Questions asked", summary.questionsAsked),
          listSection("Answers given", summary.answersGiven),
          listSection("Possible issues", summary.possibleIssues),
        ]
      : []),
  ].filter((el): el is HTMLElement => el !== null);
  return { elements, player: timeline.player };
}

function section(title: string, content: HTMLElement): HTMLElement {
  return h("section", { class: "card" }, h("h2", {}, title), content);
}

function listSection(title: string, items: string[]): HTMLElement {
  return section(
    title,
    items.length === 0
      ? h("p", { class: "muted" }, "None.")
      : h("ul", {}, ...items.map((item) => h("li", {}, item))),
  );
}

const STATUS_TEXT: Record<PlayerState, string> = {
  idle: "Play the whole stop",
  loading: "Loading audio…",
  playing: "Playing",
  paused: "Paused",
  ended: "Finished. Play again",
  error: "Couldn't load the audio. Try again",
};

/**
 * The timeline plus one control that plays the whole stop. The line being heard is highlighted
 * and kept in view, like lyrics; tapping a line plays from there.
 */
function timelineWithPlayer(
  summary: EncounterSummary,
  api: Api,
): { el: HTMLElement; player: ContinuousPlayer } {
  const rows = new Map<number, HTMLLIElement>();
  const lineSeqs = summary.timeline.map((line) => line.seq);
  const toggle = h(
    "button",
    { class: "icon-button play-all", type: "button", "aria-label": "Play" },
    icon(ICONS.play),
  );
  const status = h(
    "span",
    { class: "muted", "aria-live": "polite" },
    STATUS_TEXT.idle,
  );
  let highlighted: HTMLLIElement | null = null;

  const player = new ContinuousPlayer(
    api,
    summary.encounterId,
    playbackSeqs(summary.timeline),
    {
      onState: (state) => {
        const showPause = state === "playing" || state === "loading";
        toggle.replaceChildren(icon(showPause ? ICONS.pause : ICONS.play));
        toggle.setAttribute("aria-label", showPause ? "Pause" : "Play");
        status.textContent = STATUS_TEXT[state];
        status.classList.toggle("error", state === "error");
        if (state === "ended") highlight(null);
      },
      onSeq: (seq) => {
        const lineSeq = activeLineSeq(lineSeqs, seq);
        // Between windows (seq null) keep the current line lit rather than flicker.
        if (seq !== null)
          highlight(lineSeq === null ? null : (rows.get(lineSeq) ?? null));
      },
    },
  );

  function highlight(row: HTMLLIElement | null): void {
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
  }

  toggle.addEventListener("click", () => player.toggle());
  const list = h(
    "ol",
    { class: "timeline" },
    ...summary.timeline.map((line) => {
      const row = timelineRow(line, () => player.playFrom(line.seq));
      rows.set(line.seq, row);
      return row;
    }),
  );
  return {
    el: h(
      "div",
      { class: "stack" },
      h("div", { class: "player-bar" }, toggle, status),
      list,
    ),
    player,
  };
}

function timelineRow(
  line: SummaryLine,
  playFromHere: () => void,
): HTMLLIElement {
  // Audio with no transcript: listening is the only way to check this line.
  const untranscribed = line.text === NOT_TRANSCRIBED;
  const button = h(
    "button",
    {
      class: "line",
      type: "button",
      "aria-label": `Play from ${formatClock(line.tStartMs)}`,
    },
    h("span", { class: "time" }, formatClock(line.tStartMs)),
    h(
      "span",
      { class: "stack" },
      h(
        "span",
        { class: `speaker ${line.speaker}` },
        SPEAKER_LABELS[line.speaker],
      ),
      untranscribed
        ? h("span", { class: "muted" }, "Not transcribed. Play the audio.")
        : h("span", {}, line.text),
    ),
  );
  button.addEventListener("click", playFromHere);
  return h("li", untranscribed ? { class: "untranscribed" } : {}, button);
}
