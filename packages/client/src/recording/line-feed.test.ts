import { describe, expect, it } from "vitest";
import { applyLine, EMPTY_VIEW, LineFeed, type TimedLine } from "./line-feed";

const line = (text: string, atMs: number, quiet = false): TimedLine => ({
  text,
  detail: null,
  quiet,
  atMs,
});

describe("LineFeed", () => {
  it("keeps every line for a screen that opens later", () => {
    const feed = new LineFeed();
    expect(feed.lines).toEqual([]);
    feed.publish(line("Stay calm and relaxed.", 0));
    feed.publish(line("You can stay silent.", 31_000));
    expect(feed.lines.map((l) => l.text)).toEqual([
      "Stay calm and relaxed.",
      "You can stay silent.",
    ]);
  });

  it("tells listeners about new lines until they unsubscribe", () => {
    const feed = new LineFeed();
    const seen: string[] = [];
    const unsubscribe = feed.subscribe((l) => seen.push(l.text));
    feed.publish(line("One", 1_000));
    unsubscribe();
    feed.publish(line("Two", 2_000));
    expect(seen).toEqual(["One"]);
  });
});

describe("applyLine", () => {
  const coaching = line("You can say you don't consent.", 62_000);
  const heartbeat = line("Still listening.", 92_000, true);

  it("puts a line that isn't quiet in the big area and clears the status", () => {
    const view = applyLine(
      { main: null, status: "Still listening." },
      coaching,
    );
    expect(view).toEqual({ main: coaching, status: null });
  });

  it("puts a quiet line in the status and keeps the same big line", () => {
    const before = applyLine(EMPTY_VIEW, coaching);
    const after = applyLine(before, heartbeat);
    expect(after.status).toBe("Still listening.");
    // The same object, so the screen doesn't redraw or re-animate it.
    expect(after.main).toBe(before.main);
  });

  it("replaces one status line with the next quiet one", () => {
    const view = [
      coaching,
      heartbeat,
      line("Connected again.", 95_000, true),
    ].reduce(applyLine, EMPTY_VIEW);
    expect(view).toEqual({ main: coaching, status: "Connected again." });
  });

  it("rebuilds the view from all lines, for a screen that opens late", () => {
    const start = line("Stay calm and relaxed.", 0);
    expect([start, heartbeat].reduce(applyLine, EMPTY_VIEW)).toEqual({
      main: start,
      status: "Still listening.",
    });
  });
});
