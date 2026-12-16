import { JURISDICTION } from "../jurisdiction";
import {
  applyLine,
  type CoachView,
  EMPTY_VIEW,
  type LineFeed,
  type TimedLine,
} from "../recording/line-feed";
import { isBackdropTap } from "../ui/backdrop";
import { formatClock, h, type Screen } from "../ui/dom";

/*
 * The stop with covert mode off: the latest line in big text, kept until the next one comes.
 * Stop is the only control. Lines come from the session's LineFeed, not toasts.
 */

export interface CoachProps {
  startedAt: number;
  feed: LineFeed;
  onStop(): void;
}

export function coachScreen({ startedAt, feed, onStop }: CoachProps): Screen {
  const elapsed = h("span", {}, "0:00");
  const tick = () => {
    elapsed.textContent = formatClock(Date.now() - startedAt);
  };
  tick();
  const timer = setInterval(tick, 1000);

  const status = h("p", { class: "live-status", role: "status" });
  const stage = h("div", {
    class: "live-stage",
    role: "status",
    "aria-live": "assertive",
  });
  let view: CoachView = feed.lines.reduce(applyLine, EMPTY_VIEW);
  const render = (previous: CoachView | null) => {
    status.textContent = view.status ?? "";
    // Redraw (and animate) only when the big line changed, not for a status line.
    if (previous !== null && previous.main === view.main) return;
    stage.replaceChildren(
      view.main === null
        ? h("p", { class: "live-waiting" }, "Listening. Coaching shows here.")
        : lineBlock(view.main),
    );
  };
  render(null);
  const unsubscribe = feed.subscribe((line) => {
    const previous = view;
    view = applyLine(view, line);
    render(previous);
  });

  const sheet = stopSheet(onStop);
  const stop = h(
    "button",
    { class: "live-stop", type: "button", "aria-label": "Stop recording" },
    h("span", { class: "live-stop-icon", "aria-hidden": "true" }),
  );
  stop.addEventListener("click", () => sheet.showModal());

  return {
    el: h(
      "section",
      { class: "screen live" },
      h(
        "div",
        {},
        h(
          "div",
          { class: "live-top" },
          h(
            "span",
            { class: "live-recording" },
            h("span", { class: "live-dot", "aria-hidden": "true" }),
            h("span", {}, "Recording · ", elapsed),
          ),
          h("span", { class: "live-place" }, JURISDICTION.name),
        ),
        status,
      ),
      stage,
      h(
        "div",
        { class: "live-bottom" },
        stop,
        h("span", { class: "live-stop-label" }, "Stop"),
      ),
      sheet,
    ),
    dispose: () => {
      clearInterval(timer);
      unsubscribe();
    },
  };
}

/** One line: who it is for and when, the text, and its source or reason if any. */
function lineBlock(line: TimedLine): HTMLElement {
  return h(
    "div",
    { class: "live-line" },
    h(
      "span",
      { class: "live-label" },
      `REARVIEW TO YOU · ${formatClock(line.atMs)}`,
    ),
    h("p", { class: "live-text" }, line.text),
    line.detail === null
      ? null
      : h("span", { class: "live-source" }, line.detail),
  );
}

/** "Stop recording?" Keep recording (or a backdrop tap) closes it; Stop and save ends the stop. */
function stopSheet(onStop: () => void): HTMLDialogElement {
  const keep = h(
    "button",
    { class: "primary wide", type: "button" },
    "Keep recording",
  );
  const save = h(
    "button",
    { class: "secondary wide", type: "button" },
    "Stop and save",
  );
  const titleId = "coach-stop-title";
  const sheet = h(
    "dialog",
    {
      class: "sheet live-sheet",
      role: "alertdialog",
      "aria-labelledby": titleId,
    },
    h("h2", { class: "dialog-title", id: titleId }, "Stop recording?"),
    h(
      "p",
      { class: "muted" },
      "Rearview saves the stop and writes the summary.",
    ),
    keep,
    save,
  );
  keep.addEventListener("click", () => sheet.close());
  save.addEventListener("click", () => {
    sheet.close();
    onStop();
  });
  sheet.addEventListener("click", (event) => {
    const point = { x: event.clientX, y: event.clientY };
    if (
      isBackdropTap(
        event.target === sheet,
        point,
        sheet.getBoundingClientRect(),
      )
    )
      sheet.close();
  });
  return sheet;
}
