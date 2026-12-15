import type { StopListItem } from "@rearview/shared";
import type { Api } from "../api";
import { formatDateTime, h, header, ICONS, icon, type Screen } from "../dom";
import { routes } from "../router";
import type { LocalBuffer } from "../store";

export interface StopsProps {
  api: Api;
  buffer: LocalBuffer | null;
  /** Set while the last stop is still uploading and closing. */
  finishing: Promise<void> | null;
}

export function statusLabel(stop: StopListItem): string {
  if (stop.status === "interrupted") {
    return stop.summaryReady ? "Interrupted · Summary ready" : "Interrupted";
  }
  return stop.summaryReady ? "Summary ready" : "In progress";
}

export function stopsScreen({ api, buffer, finishing }: StopsProps): Screen {
  const banner = h(
    "p",
    { class: "banner", hidden: !finishing },
    "Saving the last audio of your stop…",
  );
  const pendingNote = h("p", { class: "muted small", hidden: true });
  const list = h(
    "div",
    { class: "list" },
    h("p", { class: "muted" }, "Loading…"),
  );
  let disposed = false;

  const load = () => {
    list.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    api
      .listStops()
      .then(({ stops }) => {
        if (disposed) return;
        list.replaceChildren(
          ...(stops.length === 0
            ? [h("p", { class: "muted" }, "No stops yet.")]
            : stops.map(stopRow)),
        );
      })
      .catch((error: unknown) => {
        console.error("Could not load stops", error);
        if (disposed) return;
        const retry = h(
          "button",
          { class: "secondary", type: "button" },
          "Try again",
        );
        retry.addEventListener("click", load);
        list.replaceChildren(
          h("p", { class: "error" }, "Couldn't load your stops."),
          retry,
        );
      });
    if (buffer) showPending(buffer, pendingNote, () => disposed);
  };

  finishing
    ?.catch((error: unknown) => {
      console.error("Finishing the stop failed", error);
    })
    .finally(() => {
      if (disposed) return;
      banner.hidden = true;
      load();
    });
  load();

  return {
    el: h(
      "section",
      { class: "screen" },
      header("Stops", routes.home),
      banner,
      list,
      pendingNote,
    ),
    dispose: () => {
      disposed = true;
    },
  };
}

function stopRow(stop: StopListItem): HTMLElement {
  const label = statusLabel(stop);
  return h(
    "a",
    { class: "card row-link", href: routes.summary(stop.encounterId) },
    h(
      "span",
      { class: "stack" },
      h("span", {}, formatDateTime(new Date(stop.startedAt))),
      h("span", { class: `pill ${stop.summaryReady ? "ok" : "wait"}` }, label),
    ),
    icon(ICONS.chevron),
  );
}

function showPending(
  buffer: LocalBuffer,
  note: HTMLElement,
  isDisposed: () => boolean,
): void {
  buffer
    .encounters()
    .then((encounters) =>
      Promise.all(encounters.map((e) => buffer.countWindows(e.encounterId))),
    )
    .then((counts) => {
      if (isDisposed()) return;
      const total = counts.reduce((sum, n) => sum + n, 0);
      note.hidden = total === 0;
      note.textContent = `${total} piece${total === 1 ? "" : "s"} of audio still on this phone. Rearview uploads them when it can.`;
    })
    .catch((error: unknown) => {
      console.error("Could not count buffered audio", error);
    });
}
