import { describe, expect, it } from "vitest";
import { loadCorpus } from "../../src/corpus/load";
import { retrieve } from "../../src/corpus/retrieve";

const corpus = loadCorpus();

function idsFor(turnText: string): string[] {
  return retrieve(corpus, turnText).map((section) => section.id);
}

describe("us-ny-nyc corpus content", () => {
  it("loads with unique ids and a sensible size", () => {
    expect(corpus.jurisdiction).toBe("us-ny-nyc");
    const ids = corpus.sections.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(15);
    expect(ids.length).toBeLessThanOrEqual(30);
  });

  it("covers every level", () => {
    const levels = new Set(corpus.sections.map((section) => section.level));
    expect([...levels].sort()).toEqual(["city", "federal", "state"]);
  });

  it.each([
    ["Can I search your car?", "consent-search"],
    ["Mind if I take a look inside?", "consent-search"],
    ["Step out of the vehicle, please.", "order-driver-out"],
    ["License and registration.", "show-license"],
    ["License and registration.", "show-registration"],
    ["Do you have proof of insurance?", "show-insurance"],
    ["Officer, am I free to go?", "free-to-go"],
    ["We're going to wait here for the K-9 unit.", "stop-length"],
    ["Turn around, I'm going to pat you down.", "frisk"],
    ["Any weapons in the car?", "weapons-question-ny"],
    ["I smell weed in the car.", "cannabis-odor"],
    ["Have you been drinking tonight?", "breath-screening-test"],
    ["Put the phone down and stop recording.", "record-police-ny"],
    ["Can I get your badge number?", "officer-id-nyc"],
    ["Where are you headed tonight?", "right-to-stay-silent"],
    ["I'm going to walk the dog around the car.", "dog-sniff-ny"],
    ["Can I see your phone? Unlock it for me.", "phone-search"],
    ["Where were you born? Are you a citizen?", "immigration-status-nyc"],
    ["I'm writing you a ticket for speeding.", "traffic-ticket-nyc"],
    ["Are you a US citizen?", "false-citizenship-claim"],
  ])("%s -> %s", (turnText, expectedId) => {
    expect(idsFor(turnText)).toContain(expectedId);
  });

  it("ranks the most specific section first for common lines", () => {
    expect(idsFor("Can I search your car?")[0]).toBe("consent-search");
    expect(idsFor("Step out of the vehicle.")[0]).toBe("order-driver-out");
    expect(idsFor("Am I free to go?")[0]).toBe("free-to-go");
  });

  it("has no calm or hands-visible reminders in sections", () => {
    const reminder =
      /\bcalm|\bslow|\bhands (visible|where|in view)|\bkeep your hands/i;
    const withReminder = corpus.sections
      .filter((section) => reminder.test(section.text))
      .map((section) => section.id);
    expect(withReminder).toEqual([]);
  });

  it("gives one citizenship line, not two", () => {
    const ids = idsFor("Are you a US citizen?");
    expect(ids[0]).toBe("false-citizenship-claim");
    expect(ids).not.toContain("immigration-status-nyc");
  });

  it.each([
    "My Visa card is in the glovebox.",
    "Watch out for ice on the road.",
    "I forgot my password again.",
    "My mom is a senior citizen.",
    "I pulled you over for using your cell phone.",
  ])(
    "does not match immigration, citizenship or phone sections: %s",
    (turnText) => {
      const ids = idsFor(turnText);
      expect(ids).not.toContain("immigration-status-nyc");
      expect(ids).not.toContain("false-citizenship-claim");
      expect(ids).not.toContain("phone-search");
    },
  );

  it("finds nothing for small talk", () => {
    expect(idsFor("Have a good night.")).toEqual([]);
  });
});
