/*
 * Runs on the audio thread. Collects mono input at the context's sample rate and posts it to
 * the main thread in chunks, which resamples and windows it. Kept tiny on purpose.
 *
 * Messages to the main thread: { type: "samples", samples: Float32Array } and
 * { type: "flushed", id } (after any partial chunk), in that order.
 */

/** About 85 ms at 48 kHz: few messages, low latency. */
const CHUNK = 4096;

class CaptureProcessor extends AudioWorkletProcessor {
  private chunk = new Float32Array(CHUNK);
  private filled = 0;

  constructor() {
    super();
    this.port.onmessage = (event) => {
      const data = event.data;
      if (
        typeof data === "object" &&
        data !== null &&
        "type" in data &&
        data.type === "flush" &&
        "id" in data
      ) {
        this.post();
        this.port.postMessage({ type: "flushed", id: data.id }, []);
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    // The node is set to one channel ("explicit"), so the browser has already mixed down.
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const count = Math.min(CHUNK - this.filled, channel.length - offset);
      this.chunk.set(channel.subarray(offset, offset + count), this.filled);
      this.filled += count;
      offset += count;
      if (this.filled === CHUNK) this.post();
    }
    return true;
  }

  private post(): void {
    if (this.filled === 0) return;
    const samples = this.chunk.slice(0, this.filled);
    this.port.postMessage({ type: "samples", samples }, [samples.buffer]);
    this.filled = 0;
  }
}

registerProcessor("rearview-capture", CaptureProcessor);
