import processorUrl from "../worklet/capture-processor.ts?worker&url";
import { Resampler } from "./resampler";
import { DEFAULT_SOFT_CUT } from "./soft-cut";
import { type AudioWindow, Windower } from "./windower";

export const CAPTURE_RATE = 16_000;

export interface CaptureHandlers {
  onWindow(window: AudioWindow): void;
  /** The mic stopped delivering audio (track ended, or the audio context died). */
  onMicLost(reason: string): void;
}

export class MicUnavailableError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "MicUnavailableError";
  }
}

/**
 * Mic → AudioWorklet → 16 kHz mono windows. MediaRecorder is not used: its timeslice chunks
 * aren't independently decodable.
 */
export class Capture {
  private readonly resampler: Resampler;
  private readonly windower = new Windower({
    ...DEFAULT_SOFT_CUT,
    sampleRate: CAPTURE_RATE,
  });
  private nextFlushId = 0;
  private readonly flushWaiters = new Map<number, () => void>();
  private stopped = false;

  private constructor(
    private readonly context: AudioContext,
    private readonly stream: MediaStream,
    private readonly node: AudioWorkletNode,
    private readonly handlers: CaptureHandlers,
  ) {
    this.resampler = new Resampler(context.sampleRate, CAPTURE_RATE);
    node.port.onmessage = (event: MessageEvent<unknown>) =>
      this.onMessage(event.data);
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", () => this.lost("mic track ended"));
    }
    context.addEventListener("statechange", () => this.onStateChange());
  }

  /**
   * Must be called synchronously inside the Start tap: browsers only let an audio context
   * start from a user gesture.
   */
  static createContext(): AudioContext {
    return new AudioContext();
  }

  /** Throws MicUnavailableError if the mic can't be opened. */
  static async start(
    context: AudioContext,
    handlers: CaptureHandlers,
  ): Promise<Capture> {
    const { stream, node } = await openMic(context);
    return new Capture(context, stream, node, handlers);
  }

  /** Cuts whatever is buffered as a window now (best effort on pagehide). */
  async flush(): Promise<void> {
    await this.drainWorklet();
    this.emitFinal();
  }

  /** Stops the mic and cuts the final partial window. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    await this.drainWorklet();
    this.stopped = true;
    this.emitFinal();
    for (const track of this.stream.getTracks()) track.stop();
    this.node.disconnect();
    await this.context.close();
  }

  /** Asks the worklet for its partial chunk and waits until it has arrived. */
  private drainWorklet(): Promise<void> {
    if (this.stopped || this.context.state === "closed") {
      return Promise.resolve();
    }
    const id = this.nextFlushId++;
    return new Promise((resolve) => {
      // If the audio thread is stuck, don't hang Stop: give up on the partial chunk.
      const timer = setTimeout(() => {
        this.flushWaiters.delete(id);
        console.warn("Worklet flush timed out");
        resolve();
      }, 1000);
      this.flushWaiters.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      this.node.port.postMessage({ type: "flush", id });
    });
  }

  private emitFinal(): void {
    const window = this.windower.flush();
    if (window) this.handlers.onWindow(window);
  }

  private onMessage(data: unknown): void {
    if (typeof data !== "object" || data === null || !("type" in data)) return;
    if (data.type === "samples" && "samples" in data) {
      if (!(data.samples instanceof Float32Array) || this.stopped) return;
      const resampled = this.resampler.process(data.samples);
      for (const window of this.windower.push(resampled)) {
        this.handlers.onWindow(window);
      }
    } else if (data.type === "flushed" && "id" in data) {
      if (typeof data.id !== "number") return;
      this.flushWaiters.get(data.id)?.();
      this.flushWaiters.delete(data.id);
    }
  }

  private onStateChange(): void {
    if (this.stopped) return;
    const state: string = this.context.state;
    if (state === "running") return;
    // iOS moves the context to "interrupted" (e.g. a phone call); try to resume it.
    this.context.resume().then(
      () => undefined,
      (error: unknown) => this.lost(`audio context ${state}: ${String(error)}`),
    );
  }

  private lost(reason: string): void {
    if (!this.stopped) this.handlers.onMicLost(reason);
  }
}

/**
 * Opens the mic and routes it through the capture worklet, which posts float samples at the
 * context's rate. Throws MicUnavailableError (and closes the context) if anything fails.
 */
export async function openMic(
  context: AudioContext,
): Promise<{ stream: MediaStream; node: AudioWorkletNode }> {
  let stream: MediaStream;
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("this browser has no microphone access");
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    await context.close();
    throw new MicUnavailableError(error);
  }
  try {
    await context.audioWorklet.addModule(processorUrl);
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, "rearview-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
    });
    source.connect(node);
    // The node outputs silence; connecting it keeps every browser pulling audio through it.
    node.connect(context.destination);
    return { stream, node };
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    await context.close();
    throw new MicUnavailableError(error);
  }
}
