import { formatClock, h, ICONS, icon, type Screen } from "../ui/dom";

/*
 * Looks like a music player, so the screen draws no attention. Only Pause works: it is the
 * way to end the stop. There is no real pause and no text input.
 */

const TRACK = { title: "Slow Morning", artist: "Harbor Lights" };
const TRACK_MS = 232_000;

export interface RecordingProps {
  startedAt: number;
  onStop(): void;
}

export function recordingScreen({ startedAt, onStop }: RecordingProps): Screen {
  const elapsed = h("span", {}, "0:00");
  const fill = h("div", { class: "fill" });
  const update = () => {
    const position = (Date.now() - startedAt) % TRACK_MS;
    elapsed.textContent = formatClock(position);
    fill.style.width = `${(position / TRACK_MS) * 100}%`;
  };
  update();
  const timer = setInterval(update, 1000);

  const keepPlaying = h(
    "button",
    { class: "secondary", type: "button" },
    "Keep playing",
  );
  const stop = h("button", { class: "primary", type: "button" }, "Stop");
  const dialog = h(
    "dialog",
    { class: "card confirm" },
    h("p", { class: "dialog-title" }, "Stop playback?"),
    h("div", { class: "row" }, keepPlaying, stop),
  );
  keepPlaying.addEventListener("click", () => dialog.close());
  stop.addEventListener("click", () => {
    dialog.close();
    onStop();
  });

  // Previous and next look real but do nothing.
  const previous = h(
    "button",
    { class: "icon-button", type: "button", "aria-label": "Previous" },
    icon(ICONS.previous),
  );
  const next = h(
    "button",
    { class: "icon-button", type: "button", "aria-label": "Next" },
    icon(ICONS.next),
  );
  const pause = h(
    "button",
    { class: "play-pause", type: "button", "aria-label": "Pause" },
    icon(ICONS.pause),
  );
  pause.addEventListener("click", () => dialog.showModal());

  const previousTitle = document.title;
  document.title = `${TRACK.title} · ${TRACK.artist}`;

  return {
    el: h(
      "section",
      { class: "screen player" },
      h("p", { class: "muted small center-text" }, "Now playing"),
      h("div", { class: "artwork", "aria-hidden": "true" }),
      h(
        "div",
        { class: "track" },
        h("h1", {}, TRACK.title),
        h("p", { class: "muted" }, TRACK.artist),
      ),
      h(
        "div",
        { class: "progress" },
        h("div", { class: "bar-track" }, fill),
        h(
          "div",
          { class: "times" },
          elapsed,
          h("span", {}, formatClock(TRACK_MS)),
        ),
      ),
      h("div", { class: "controls" }, previous, pause, next),
      dialog,
    ),
    dispose: () => {
      clearInterval(timer);
      document.title = previousTitle;
    },
  };
}
