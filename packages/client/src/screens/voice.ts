import {
  cancelSpeech,
  englishVoices,
  onVoicesChanged,
  SPEECH_RATES,
  selectedRate,
  selectedVoiceUri,
  selectRate,
  selectVoice,
  speak,
  speechSupported,
} from "../audio/speech";
import { LINES } from "../recording/alerts";
import { routes } from "../router";
import { h, header, ICONS, icon, type Screen } from "../ui/dom";

export function voiceScreen(): Screen {
  const list = h("div", {
    class: "card voices",
    role: "radiogroup",
    "aria-label": "Voice",
  });
  const renderVoices = () => {
    const available = englishVoices();
    const chosen = selectedVoiceUri();
    const chosenExists = available.some((voice) => voice.voiceURI === chosen);
    const options =
      available.length === 0
        ? [option("Device default", "", true, () => choose(null))]
        : available.map((voice) =>
            option(
              voice.name,
              voice.lang,
              chosenExists && voice.voiceURI === chosen,
              () => choose(voice.voiceURI),
            ),
          );
    list.replaceChildren(...options);
  };
  const choose = (voiceUri: string | null) => {
    selectVoice(voiceUri);
    renderVoices();
  };
  renderVoices();
  const unsubscribe = onVoicesChanged(renderVoices);

  const speeds = h("div", {
    class: "pills",
    role: "radiogroup",
    "aria-label": "Speed",
  });
  const renderSpeeds = () => {
    const current = selectedRate();
    speeds.replaceChildren(
      ...SPEECH_RATES.map(({ label, rate }) => {
        const pill = h(
          "button",
          {
            class: `pill-button${rate === current ? " selected" : ""}`,
            type: "button",
            role: "radio",
            "aria-checked": String(rate === current),
          },
          label,
        );
        pill.addEventListener("click", () => {
          selectRate(rate);
          renderSpeeds();
        });
        return pill;
      }),
    );
  };
  renderSpeeds();

  const sample = h(
    "button",
    { class: "primary big", type: "button", disabled: !speechSupported() },
    "Play sample",
  );
  sample.addEventListener("click", () => {
    cancelSpeech();
    speak({ text: LINES.start, quiet: false });
  });

  return {
    el: h(
      "section",
      { class: "screen" },
      header("Coaching voice", routes.settings),
      h(
        "p",
        { class: "muted" },
        "The voices on this phone. Pick one and play the sample in your earbud.",
      ),
      speechSupported()
        ? list
        : h(
            "p",
            { class: "error" },
            "This browser can't speak, so Rearview can't coach you here.",
          ),
      h("h2", { class: "label" }, "Speed"),
      speeds,
      sample,
    ),
    dispose: unsubscribe,
  };
}

function option(
  name: string,
  lang: string,
  selected: boolean,
  onSelect: () => void,
): HTMLElement {
  const button = h(
    "button",
    {
      class: `voice${selected ? " selected" : ""}`,
      type: "button",
      role: "radio",
      "aria-checked": String(selected),
    },
    h(
      "span",
      { class: "stack" },
      h("span", {}, name),
      lang ? h("span", { class: "muted small" }, lang) : null,
    ),
    selected ? icon(ICONS.check, "icon accent") : null,
  );
  button.addEventListener("click", onSelect);
  return button;
}
