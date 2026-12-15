import type {
  CoachingLine,
  EncounterSummary,
  SummaryLine,
} from "@rearview/shared";
import type { Api } from "../../api/api";
import { ContinuousPlayer } from "../../audio/playback/continuous-player";
import {
  activeLineIndex,
  playableWindows,
} from "../../audio/playback/timeline";
import { formatClock, h, ICONS, icon } from "../../ui/dom";
import { NOT_TRANSCRIBED, SPEAKER_LABELS } from "./labels";
import { playerControls } from "./player-controls";
import { transcriptItems } from "./transcript-items";

export function logPanel(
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
