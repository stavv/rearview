import { describe, expect, it } from "vitest";
import { voicesOfPart } from "../../src/speakers/find-voices";
import {
  buildNamingMessages,
  interpretNaming,
  namesForOthers,
  nameVoices,
  namingSchema,
} from "../../src/speakers/naming";
import { type DiarizedWord, diarizedWords } from "../../src/speakers/nova";
import {
  SIGNATURE_VOICE,
  signatureSpeaker,
  voiceLines,
  voiceOf,
  voiceSamples,
  voiceSpans,
} from "../../src/speakers/voices";
import type { TimedWord } from "../../src/speech/words";
import { filled } from "../fixtures/audio";

const word = (startMs: number, speaker: number): DiarizedWord => ({
  startMs,
  endMs: startMs + 400,
  speaker,
});

const timed = (text: string, startMs: number): TimedWord => ({
  text,
  startMs,
  endMs: startMs + 400,
});

describe("voices from voice numbers", () => {
  it("finds the signature's voice only when one number clearly read it", () => {
    const clear = [word(0, 1), word(500, 1), word(1000, 1), word(1500, 0)];
    expect(signatureSpeaker(clear, 2000)).toBe(1);
    const mixed = [word(0, 1), word(500, 0), word(1000, 1), word(1500, 0)];
    expect(signatureSpeaker(mixed, 2000)).toBeNull();
    expect(signatureSpeaker([word(3000, 1)], 2000)).toBeNull();
  });

  it("maps voices to encounter time, drops the signature and names its voice", () => {
    const words = [
      word(0, 1),
      word(1000, 1), // signature, cut at 2500
      word(3000, 0),
      word(3500, 0),
      word(4500, 1),
    ];
    const spans = voiceSpans(
      words,
      { startMs: 60_000 },
      { signatureCutMs: 2500, stopOffsetMs: 3000 },
      "p2v",
    );
    expect(spans).toEqual([
      { startMs: 60_000, endMs: 60_900, voice: "p2v0" },
      { startMs: 61_500, endMs: 61_900, voice: SIGNATURE_VOICE },
    ]);
  });

  it("places a word on the voice at its midpoint, snaps near ones, and leaves far ones", () => {
    const spans = [
      { startMs: 0, endMs: 1000, voice: "v0" },
      { startMs: 2000, endMs: 3000, voice: "you" },
    ];
    expect(voiceOf(timed("a", 200), spans)).toBe("v0");
    expect(voiceOf(timed("b", 2300), spans)).toBe("you");
    expect(voiceOf(timed("c", 1300), spans)).toBe("v0");
    expect(voiceOf(timed("d", 1700), spans)).toBe("you");
    expect(voiceOf(timed("e", 5000), spans)).toBeNull();
    expect(voiceOf(timed("f", 0), [])).toBeNull();
  });

  it("splits a run of words where the voice changes, so two people never share a line", () => {
    const spans = [
      { startMs: 0, endMs: 1300, voice: "v0" },
      { startMs: 1350, endMs: 2500, voice: "you" },
      { startMs: 9000, endMs: 9500, voice: "you" },
    ];
    // One Whisper run with no pause: "Mind if I take a look? No."
    const words = [
      timed("Mind", 0),
      timed("if", 450),
      timed("I", 900),
      timed("No.", 1400),
      timed("Sorry.", 1900),
      timed("Okay.", 9000),
    ];
    const lines = voiceLines(words, spans, { v0: "officer", you: "user" });
    expect(lines).toEqual([
      { startMs: 0, endMs: 1300, speaker: "officer", text: "Mind if I" },
      { startMs: 1400, endMs: 2300, speaker: "user", text: "No. Sorry." },
      // Same voice after a long pause: a new line.
      { startMs: 9000, endMs: 9400, speaker: "user", text: "Okay." },
    ]);
    expect(voiceLines(words, spans, {})[0]?.speaker).toBe("unattributed");
  });

  it("collects what each voice said for naming", () => {
    const spans = [
      { startMs: 0, endMs: 1000, voice: "v0" },
      { startMs: 1000, endMs: 2000, voice: "you" },
    ];
    expect(
      voiceSamples([timed("License", 0), timed("Sure", 1100)], spans),
    ).toEqual([
      { voice: "v0", text: "License" },
      { voice: "you", text: "Sure" },
    ]);
  });
});

describe("naming voices", () => {
  const samples = [
    { voice: "you", text: "Sure, one moment." },
    { voice: "v0", text: "License and registration, please." },
    { voice: "v2", text: "Unit four, copy." },
  ];

  it("shows the driver as context and asks only about the other voices", () => {
    const [, user] = buildNamingMessages(samples);
    expect(user?.content).toContain("THE DRIVER");
    expect(user?.content).toContain("Sure, one moment.");
    expect(user?.content).toContain("[v0] License and registration");
    expect(user?.content).not.toContain("[you]");
  });

  it("keeps only names of voices it was asked about, with known speakers", () => {
    expect(
      interpretNaming(
        {
          voices: [
            { voice: "v0", speaker: "officer" },
            { voice: "you", speaker: "officer" },
            { voice: "v2", speaker: "radio" },
          ],
        },
        ["v0", "v2"],
        namesForOthers(false),
      ),
    ).toEqual({ v0: "officer" });
    expect(() =>
      interpretNaming({ voices: [] }, ["v0"], namesForOthers(false)),
    ).toThrow();
    expect(() => interpretNaming({}, ["v0"], namesForOthers(false))).toThrow();
  });

  it("never names another voice the driver once the signature matched", () => {
    const [system] = buildNamingMessages(samples);
    expect(system?.content).not.toContain('"user"');
    expect(
      namingSchema(namesForOthers(true)).properties.voices.items.properties
        .speaker.enum,
    ).toEqual(["officer", "unattributed"]);
    expect(
      interpretNaming(
        {
          voices: [
            { voice: "v0", speaker: "user" },
            { voice: "v2", speaker: "officer" },
          ],
        },
        ["v0", "v2"],
        namesForOthers(true),
      ),
    ).toEqual({ v2: "officer" });
  });

  it("may name the driver from the words when no voice matched the signature", () => {
    const unmatched = samples.filter((s) => s.voice !== "you");
    const [system] = buildNamingMessages(unmatched);
    expect(system?.content).toContain('"user" (the driver)');
  });

  it("makes no LLM call when the signature's voice is the only one", async () => {
    let calls = 0;
    const run = async (): Promise<unknown> => {
      calls++;
      return {};
    };
    expect(
      await nameVoices(run, "m", [samples[0] ?? { voice: "you", text: "" }]),
    ).toEqual({});
    expect(calls).toBe(0);
  });

  it("asks in JSON mode and reads the answer", async () => {
    const run = async (
      _model: string,
      inputs: Record<string, unknown>,
    ): Promise<unknown> => {
      expect(inputs.response_format).toBeDefined();
      return { response: { voices: [{ voice: "v0", speaker: "officer" }] } };
    };
    expect(await nameVoices(run, "m", samples)).toEqual({ v0: "officer" });
  });
});

describe("nova-3 output", () => {
  it("reads words with voice numbers, in ms", () => {
    expect(
      diarizedWords({
        results: {
          channels: [
            {
              alternatives: [
                {
                  words: [
                    { word: "hi", start: 1.5, end: 1.75, speaker: 0 },
                    { word: "yo", start: 2, end: 2.5, speaker: 1 },
                  ],
                },
              ],
            },
          ],
        },
      }),
    ).toEqual([
      { startMs: 1500, endMs: 1750, speaker: 0 },
      { startMs: 2000, endMs: 2500, speaker: 1 },
    ]);
  });

  it("fails on output without words or without voice numbers", () => {
    expect(() => diarizedWords({ results: {} })).toThrow();
    expect(() =>
      diarizedWords({
        results: {
          channels: [
            { alternatives: [{ words: [{ word: "hi", start: 1, end: 2 }] }] },
          ],
        },
      }),
    ).toThrow();
  });

  it("sends one file of the right length and maps the answer to the stop", async () => {
    const signature = filled(2000, 1);
    let received = 0;
    let inputsSeen: Record<string, unknown> = {};
    const run = async (
      _model: string,
      inputs: Record<string, unknown>,
    ): Promise<unknown> => {
      inputsSeen = inputs;
      const audio = inputs.audio;
      if (
        typeof audio !== "object" ||
        audio === null ||
        !("body" in audio) ||
        !(audio.body instanceof ReadableStream)
      ) {
        throw new Error("no audio stream");
      }
      received = (await new Response(audio.body).arrayBuffer()).byteLength;
      // Signature 0–2 s (cut at 2.5 s), stop starts at 3 s in the file.
      return {
        results: {
          channels: [
            {
              alternatives: [
                {
                  words: [
                    { start: 0.2, end: 0.6, speaker: 1 },
                    { start: 1.2, end: 1.6, speaker: 1 },
                    { start: 3.5, end: 4, speaker: 0 },
                    { start: 6, end: 6.5, speaker: 1 },
                  ],
                },
              ],
            },
          ],
        },
      };
    };
    const spans = await voicesOfPart(
      {
        run,
        model: "nova",
        readSignature: async () => signature,
        readWindow: async () => filled(5000, 2),
      },
      {
        startMs: 0,
        endMs: 5000,
        rows: [{ seq: 0, tStartMs: 0, tEndMs: 5000 }],
      },
      "v",
    );
    expect(inputsSeen.diarize).toBe(true);
    expect(received).toBe(44 + (2000 + 1000 + 5000) * 32);
    expect(spans).toEqual([
      { startMs: 500, endMs: 1000, voice: "v0" },
      { startMs: 3000, endMs: 3500, voice: SIGNATURE_VOICE },
    ]);
  });
});
