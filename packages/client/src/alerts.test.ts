import { describe, expect, it } from "vitest";
import { AlertMonitor, LINES } from "./alerts";

/** A monitor whose socket opened at t=0. */
function connected(): AlertMonitor {
  const monitor = new AlertMonitor(0);
  monitor.socketOpened();
  return monitor;
}

describe("AlertMonitor", () => {
  it("says 'still listening' after 30 s without speech while acks arrive", () => {
    const m = connected();
    m.windowSaved(0, 6_000);
    m.acked(0, 6_500);
    expect(m.tick(29_000, false)).toBeNull();
    expect(m.tick(30_000, false)).toEqual({
      text: LINES.heartbeat,
      quiet: true,
    });
    expect(m.tick(31_000, false)).toBeNull();
  });

  it("does not heartbeat while acks have stopped", () => {
    const m = connected();
    m.acked(0, 1_000);
    expect(m.tick(40_000, false)).toBeNull();
  });

  it("does not heartbeat over other speech, and a coaching line resets it", () => {
    const m = connected();
    m.acked(0, 25_000);
    expect(m.tick(30_000, true)).toBeNull();
    m.spoke(30_500);
    m.acked(1, 50_000);
    expect(m.tick(59_000, false)).toBeNull();
    expect(m.tick(60_500, false)?.text).toBe(LINES.heartbeat);
  });

  it("announces a lost connection once when acks stop", () => {
    const m = connected();
    m.windowSaved(0, 6_000);
    expect(m.tick(21_000, false)).toBeNull();
    expect(m.tick(21_001, false)).toEqual({ text: LINES.lost, quiet: false });
    expect(m.tick(40_000, false)).toBeNull();
  });

  it("announces a closed socket after the grace period, not a quick reconnect", () => {
    const m = connected();
    m.socketClosed(10_000);
    expect(m.tick(12_000, false)).toBeNull();
    m.socketOpened();
    expect(m.tick(16_000, false)).toBeNull();
    m.socketClosed(20_000);
    expect(m.tick(25_000, false)?.text).toBe(LINES.lost);
  });

  it("announces a socket that never opens", () => {
    const m = new AlertMonitor(0);
    expect(m.tick(4_000, false)).toBeNull();
    expect(m.tick(5_000, false)?.text).toBe(LINES.lost);
  });

  it("announces recovery quietly, and only when nothing else is speaking", () => {
    const m = connected();
    m.socketClosed(0);
    expect(m.tick(6_000, false)?.text).toBe(LINES.lost);
    m.socketOpened();
    expect(m.tick(7_000, false)).toEqual({
      text: LINES.recovered,
      quiet: true,
    });

    m.socketClosed(10_000);
    expect(m.tick(16_000, false)?.text).toBe(LINES.lost);
    m.socketOpened();
    expect(m.tick(17_000, true)).toBeNull();
    expect(m.tick(18_000, false)).toBeNull();
  });

  it("re-arms the lost alert after recovery", () => {
    const m = connected();
    m.windowSaved(0, 0);
    expect(m.tick(16_000, false)?.text).toBe(LINES.lost);
    m.acked(0, 17_000);
    expect(m.tick(17_000, false)?.text).toBe(LINES.recovered);
    m.windowSaved(1, 20_000);
    expect(m.tick(36_000, false)?.text).toBe(LINES.lost);
  });

  it("announces a dead mic once", () => {
    const m = connected();
    expect(m.micEnded(1_000)?.text).toBe(LINES.micEnded);
    expect(m.micEnded(2_000)).toBeNull();
  });

  it("speaks a safe line once per degraded reason", () => {
    const m = connected();
    expect(m.degraded("quota", 1_000)?.text).toBe(LINES.degraded);
    expect(m.degraded("quota", 2_000)).toBeNull();
    expect(m.degraded("stt_failed", 3_000)?.text).toBe(LINES.degraded);
  });
});
