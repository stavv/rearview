import { JURISDICTION } from "../jurisdiction";
import { isCovertMode } from "../recording/covert-mode";
import { routes } from "../router";
import { isStandalone } from "../standalone";
import { disclaimer, h, ICONS, icon, type Screen } from "../ui/dom";

export interface HomeProps {
  /** Starts a stop. Resolves to an error message, or null once recording. */
  onStart(): Promise<string | null>;
  /** Set when the device can't buffer audio; Start is then unavailable. */
  storageError: string | null;
  /** No voice signature on this phone: Start is locked until one is recorded. */
  signatureMissing: boolean;
}

export function homeScreen({
  onStart,
  storageError,
  signatureMissing,
}: HomeProps): Screen {
  const locked = Boolean(storageError) || signatureMissing;
  const micStatus = h(
    "span",
    {},
    signatureMissing ? "No voice signature on this phone" : "Mic ready",
  );
  const error = h("p", {
    class: "error",
    role: "alert",
    hidden: !storageError,
  });
  if (storageError) error.textContent = storageError;

  const start = h(
    "button",
    {
      class: signatureMissing ? "start locked" : "start",
      type: "button",
      disabled: locked,
    },
    "Start",
  );
  start.addEventListener("click", () => {
    start.disabled = true;
    error.hidden = true;
    // onStart must run inside this tap (speech and audio unlock), so no await before it.
    onStart()
      .then((message) => {
        if (message) {
          error.textContent = message;
          error.hidden = false;
        }
      })
      .catch((cause: unknown) => {
        console.error("Start failed", cause);
        error.textContent = "Rearview couldn't start. Try again.";
        error.hidden = false;
      })
      .finally(() => {
        start.disabled = locked;
      });
  });

  if (!signatureMissing) showMicPermission(micStatus);

  const menu = h(
    "details",
    { class: "menu" },
    h(
      "summary",
      { class: "icon-button", "aria-label": "Menu" },
      icon(ICONS.menu),
    ),
    h(
      "nav",
      { class: "card" },
      h("a", { href: routes.stops }, "Stops"),
      h("a", { href: routes.settings }, "Settings"),
      h("a", { href: routes.account }, "Account"),
    ),
  );

  return {
    el: h(
      "section",
      { class: "screen home" },
      h(
        "header",
        { class: "bar" },
        h("h1", { class: "brand" }, "Rearview"),
        menu,
      ),
      signatureMissing ? null : placementTip(),
      start,
      signatureMissing
        ? h(
            "p",
            { class: "locked-note" },
            "Record your voice signature to start.",
            h("br", {}),
            h(
              "a",
              { class: "locked-link", href: routes.signature },
              "Record it now",
            ),
          )
        : null,
      h(
        "p",
        { class: "status" },
        signatureMissing ? h("span", { class: "status-dot off" }) : null,
        micStatus,
        ` · ${JURISDICTION.name} · ${JURISDICTION.scenario}`,
      ),
      error,
      isStandalone()
        ? null
        : h(
            "p",
            { class: "muted small" },
            "Tip: add Rearview to your Home Screen so it opens fast and keeps you signed in.",
          ),
      disclaimer(),
    ),
  };
}

/**
 * Where to put the phone. The web app never speaks during a stop, so the user has to see the
 * screen; the text follows Covert mode (short notes, or big text).
 */
/** Where to put the phone, which depends on how coaching shows (Covert mode). */
export function placementTipText(covert: boolean): string {
  return covert
    ? "Put the phone where you can glance at it. Coaching shows as short notes."
    : "Put the phone in a mount you can see. Coaching shows in big text.";
}

function placementTip(): HTMLElement {
  const text = placementTipText(isCovertMode(localStorage));
  return h(
    "p",
    { class: "tip", role: "note" },
    icon(ICONS.phone, "icon accent"),
    h("span", {}, text),
  );
}

/** Says "Mic blocked" when the browser already knows it will refuse. */
function showMicPermission(target: HTMLElement): void {
  if (!navigator.mediaDevices?.getUserMedia) {
    target.textContent = "No mic access in this browser";
    return;
  }
  if (!navigator.permissions?.query) return;
  navigator.permissions
    .query({ name: "microphone" })
    .then((status) => {
      const update = () => {
        target.textContent =
          status.state === "denied" ? "Mic blocked" : "Mic ready";
      };
      update();
      status.onchange = update;
    })
    .catch((error: unknown) => {
      // Some browsers can't query the mic permission; Start will ask instead.
      console.warn("Mic permission query unsupported", error);
    });
}
