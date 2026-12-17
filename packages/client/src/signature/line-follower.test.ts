import { describe, expect, it } from "vitest";
import { LineFollower } from "./line-follower";

const SPEECH = 0.7;
const SILENCE = 0.1;

/** Feeds `ms` of one level at 80 ms steps (about the meter's rate); returns moves made. */
function feed(
  follower: LineFollower,
  clock: { now: number },
  level: number,
  ms: number,
): number {
  let moves = 0;
  for (let t = 0; t < ms; t += 80) {
    clock.now += 80;
    if (follower.onLevel(level, clock.now)) moves++;
  }
  return moves;
}

describe("LineFollower", () => {
  it("moves on at a pause after a line of speech", () => {
    const follower = new LineFollower(5);
    const clock = { now: 0 };
    feed(follower, clock, SPEECH, 1600);
    expect(follower.current).toBe(0);
    expect(feed(follower, clock, SILENCE, 700)).toBe(1);
    expect(follower.current).toBe(1);
  });

  it("doesn't move on for a breath inside a line, or silence before speaking", () => {
    const follower = new LineFollower(5);
    const clock = { now: 0 };
    feed(follower, clock, SILENCE, 3000);
    expect(follower.current).toBe(0);
    feed(follower, clock, SPEECH, 500);
    feed(follower, clock, SILENCE, 300);
    feed(follower, clock, SPEECH, 400);
    expect(follower.current).toBe(0);
  });

  it("needs a full line of speech again after moving on", () => {
    const follower = new LineFollower(5);
    const clock = { now: 0 };
    feed(follower, clock, SPEECH, 1200);
    feed(follower, clock, SILENCE, 700);
    feed(follower, clock, SILENCE, 2000);
    expect(follower.current).toBe(1);
  });

  it("never goes past the last line", () => {
    const follower = new LineFollower(2);
    const clock = { now: 0 };
    for (let i = 0; i < 4; i++) {
      feed(follower, clock, SPEECH, 1200);
      feed(follower, clock, SILENCE, 700);
    }
    expect(follower.current).toBe(1);
    expect(follower.isLast).toBe(true);
  });

  it("follows a tapped line, clamped to the lines there are", () => {
    const follower = new LineFollower(5);
    follower.jumpTo(3);
    expect(follower.current).toBe(3);
    follower.jumpTo(9);
    expect(follower.current).toBe(4);
    follower.jumpTo(-1);
    expect(follower.current).toBe(0);
  });

  it("counts a long gap between readings as one short step", () => {
    const follower = new LineFollower(5);
    follower.onLevel(SPEECH, 0);
    follower.onLevel(SPEECH, 10_000);
    follower.onLevel(SILENCE, 10_080);
    follower.onLevel(SILENCE, 20_000);
    expect(follower.current).toBe(0);
  });
});
