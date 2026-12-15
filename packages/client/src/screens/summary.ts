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
  const player = new LinePlayer(api, encounterId);
  let disposed = false;

  const load = () => {
    body.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    api
      .getSummary(encounterId)
      .then((summary) => {
        if (disposed) return;
        if (summary) {
          body.replaceChildren(...renderSummary(summary, player));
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
      player.dispose();
    },
  };
}

function renderSummary(
  summary: EncounterSummary,
  player: LinePlayer,
): HTMLElement[] {
  return [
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
    section(
      "Timeline",
      summary.timeline.length === 0
        ? h("p", { class: "muted" }, "No speech was transcribed.")
        : h(
            "ol",
            { class: "timeline" },
            ...summary.timeline.map((line) => timelineRow(line, player)),
          ),
    ),
    ...(summary.written
      ? [
          listSection("Questions asked", summary.questionsAsked),
          listSection("Answers given", summary.answersGiven),
          listSection("Possible issues", summary.possibleIssues),
        ]
      : []),
  ].filter((el): el is HTMLElement => el !== null);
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

function timelineRow(line: SummaryLine, player: LinePlayer): HTMLElement {
  // Audio with no transcript: the play button is the only way to check this line.
  const untranscribed = line.text === NOT_TRANSCRIBED;
  const play = h(
    "button",
    {
      class: untranscribed ? "icon-button accent" : "icon-button",
      type: "button",
      "aria-label": `Play audio at ${formatClock(line.tStartMs)}`,
    },
    icon(ICONS.play),
  );
  play.addEventListener("click", () => player.play(line.seq, play));
  return h(
    "li",
    {},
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
    play,
  );
}

/**
 * Plays one stored window. `<audio src>` can't send the Bearer header, so the audio is
 * fetched with it and played from a blob URL.
 */
class LinePlayer {
  private readonly urls = new Map<number, string>();
  private readonly audio = new Audio();

  constructor(
    private readonly api: Api,
    private readonly encounterId: string,
  ) {}

  play(seq: number, button: HTMLButtonElement): void {
    button.disabled = true;
    this.urlFor(seq)
      .then((url) => {
        this.audio.src = url;
        return this.audio.play();
      })
      .catch((error: unknown) => {
        console.error(`Could not play audio ${seq}`, error);
        button.classList.add("failed");
      })
      .finally(() => {
        button.disabled = false;
      });
  }

  dispose(): void {
    this.audio.pause();
    this.audio.removeAttribute("src");
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  private async urlFor(seq: number): Promise<string> {
    const cached = this.urls.get(seq);
    if (cached) return cached;
    const url = URL.createObjectURL(
      await this.api.getAudio(this.encounterId, seq),
    );
    this.urls.set(seq, url);
    return url;
  }
}
