import { chooseCut, msToSamples, type SoftCutOptions } from "./soft-cut";

export interface AudioWindow {
  seq: number;
  /** Ms from encounter start, from sample counts. tEndMs of one window is tStartMs of the next. */
  tStartMs: number;
  tEndMs: number;
  samples: Float32Array;
}

/**
 * Splits a continuous 16 kHz stream into windows that don't overlap and leave no gaps.
 * A window is cut once 6 s are buffered, at the quietest point between 4 and 6 s.
 */
export class Windower {
  private buffer: Float32Array;
  private buffered = 0;
  /** Samples already emitted in earlier windows. */
  private emitted = 0;
  private nextSeq = 0;
  private readonly maxSamples: number;

  constructor(private readonly options: SoftCutOptions) {
    this.maxSamples = msToSamples(options.maxMs, options.sampleRate);
    this.buffer = new Float32Array(this.maxSamples * 2);
  }

  /** Adds samples; returns every window that is now complete. */
  push(samples: Float32Array): AudioWindow[] {
    this.append(samples);
    const windows: AudioWindow[] = [];
    while (this.buffered >= this.maxSamples) {
      const cut = chooseCut(
        this.buffer.subarray(0, this.maxSamples),
        this.options,
      );
      windows.push(this.take(cut));
    }
    return windows;
  }

  /**
   * Cuts everything buffered as one window (on Stop, or a best-effort flush on pagehide).
   * Returns null when less than 1 ms is buffered: the contract needs tEndMs > tStartMs.
   */
  flush(): AudioWindow | null {
    const startMs = this.toMs(this.emitted);
    const endMs = this.toMs(this.emitted + this.buffered);
    if (endMs <= startMs) return null;
    return this.take(this.buffered);
  }

  private take(count: number): AudioWindow {
    const window: AudioWindow = {
      seq: this.nextSeq++,
      tStartMs: this.toMs(this.emitted),
      tEndMs: this.toMs(this.emitted + count),
      samples: this.buffer.slice(0, count),
    };
    this.buffer.copyWithin(0, count, this.buffered);
    this.buffered -= count;
    this.emitted += count;
    return window;
  }

  private append(samples: Float32Array): void {
    const needed = this.buffered + samples.length;
    if (needed > this.buffer.length) {
      const grown = new Float32Array(Math.max(needed, this.buffer.length * 2));
      grown.set(this.buffer.subarray(0, this.buffered));
      this.buffer = grown;
    }
    this.buffer.set(samples, this.buffered);
    this.buffered = needed;
  }

  /** Floor, so consecutive windows share their boundary exactly. */
  private toMs(sampleCount: number): number {
    return Math.floor((sampleCount * 1000) / this.options.sampleRate);
  }
}
