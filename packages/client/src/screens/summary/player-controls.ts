import type { PlayerState } from "../../audio/playback/continuous-player";
import { formatClock, h, ICONS, icon } from "../../ui/dom";

interface PlayerControls {
  el: HTMLElement;
  toggle: HTMLButtonElement;
  setState: (state: PlayerState) => void;
  setTime: (ms: number) => void;
  setTotal: (ms: number) => void;
}

export function playerControls(): PlayerControls {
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
