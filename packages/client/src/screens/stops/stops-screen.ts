import type { StopListItem } from "@rearview/shared";
import type { Api } from "../../api/api";
import { routes } from "../../router";
import type { LocalBuffer } from "../../sync/store";
import { confirmDialog } from "../../ui/confirm";
import { h, header, type Screen } from "../../ui/dom";
import { deleteStop } from "./delete-stop";
import { pendingNote } from "./pending-note";
import { stopOptions } from "./stop-options";
import { stopRow } from "./stop-row";

export interface StopsProps {
  api: Api;
  buffer: LocalBuffer | null;
  /** The signed-in user; only their audio on this phone is counted. */
  ownerUid: string;
  /** Set while the last stop is still uploading and closing. */
  finishing: Promise<void> | null;
}

export function stopsScreen({
  api,
  buffer,
  ownerUid,
  finishing,
}: StopsProps): Screen {
  const banner = h(
    "p",
    { class: "banner", hidden: !finishing },
    "Saving the last audio of your stop…",
  );
  const pending = buffer ? pendingNote(buffer, ownerUid) : null;
  const list = h(
    "div",
    { class: "list" },
    h("p", { class: "muted" }, "Loading…"),
  );
  let disposed = false;
  let toDelete: StopListItem | null = null;

  const confirm = confirmDialog({
    title: "Delete this stop?",
    text: "Its audio, log and overview will be deleted for good. This can't be undone.",
    confirmLabel: "Delete",
    onConfirm: async () => {
      if (toDelete === null) return;
      await deleteStop(api, buffer, toDelete.encounterId);
      if (!disposed) load();
    },
  });
  const options = stopOptions((stop) => {
    toDelete = stop;
    confirm.open();
  });

  const load = () => {
    list.replaceChildren(h("p", { class: "muted" }, "Loading…"));
    api
      .listStops()
      .then(({ stops }) => {
        if (disposed) return;
        list.replaceChildren(
          ...(stops.length === 0
            ? [h("p", { class: "muted" }, "No stops yet.")]
            : stops.map((stop) => stopRow(stop, options.open))),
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
    pending?.refresh(() => disposed);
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
      pending?.el,
      options.el,
      confirm.el,
    ),
    dispose: () => {
      disposed = true;
    },
  };
}
