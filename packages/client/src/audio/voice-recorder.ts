import { SIGNATURE_MAX_MS } from "@rearview/shared";
import { CAPTURE_RATE, openMic } from "./capture";
import { Resampler } from "./resampler";
import { encodeWav } from "./wav";

/** Quietest and loudest levels the meter shows, in dB of full scale. */
const METER_FLOOR_DB = -60;
const METER_CEILING_DB = -10;

/** Root mean square of the samples (0..1 for samples in [-1, 1]). */
export function rmsOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/** A level meter position (0..1) for an RMS value, on a dB scale so speech moves it. */
export function meterLevel(rms: number): number {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  const level = (db - METER_FLOOR_DB) / (METER_CEILING_DB - METER_FLOOR_DB);
  return Math.max(0, Math.min(1, level));
}

export interface VoiceRecorderHandlers {
  /** Meter position 0..1, about 12 times a second. */
  onLevel(level: number): void;
  /** SIGNATURE_MAX_MS is reached; no more samples are kept. */
  onFull(): void;
}

/** Records one short clip (the voice signature) as a 16 kHz mono WAV, for upload. */
export class VoiceRecorder {
  private readonly resampler: Resampler;
  private readonly chunks: Float32Array[] = [];
  private length = 0;
  private readonly maxSamples = (SIGNATURE_MAX_MS / 1000) * CAPTURE_RATE;
  private stopped = false;

  private constructor(
    private readonly context: AudioContext,
    private readonly stream: MediaStream,
    private readonly node: AudioWorkletNode,
    private readonly handlers: VoiceRecorderHandlers,
  ) {
    this.resampler = new Resampler(context.sampleRate, CAPTURE_RATE);
    node.port.onmessage = (event: MessageEvent<unknown>) =>
      this.onMessage(event.data);
  }

  /** Call from a tap: the audio context must start inside the user gesture. */
  static createContext(): AudioContext {
    return new AudioContext();
  }

  /** Throws MicUnavailableError if the mic can't be opened. */
  static async start(
    context: AudioContext,
    handlers: VoiceRecorderHandlers,
  ): Promise<VoiceRecorder> {
    const { stream, node } = await openMic(context);
    return new VoiceRecorder(context, stream, node, handlers);
  }

  get durationMs(): number {
    return (this.length / CAPTURE_RATE) * 1000;
  }

  /** Stops the mic and returns the clip as WAV bytes. */
  async stop(): Promise<Uint8Array<ArrayBuffer>> {
    await this.close();
    const samples = new Float32Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }
    return encodeWav(samples, CAPTURE_RATE);
  }

  /** Stops the mic and drops the clip. */
  async cancel(): Promise<void> {
    await this.close();
    this.chunks.length = 0;
    this.length = 0;
  }

  private async close(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const track of this.stream.getTracks()) track.stop();
    this.node.disconnect();
    await this.context.close();
  }

  private onMessage(data: unknown): void {
    if (this.stopped) return;
    if (typeof data !== "object" || data === null || !("type" in data)) return;
    if (data.type !== "samples" || !("samples" in data)) return;
    if (!(data.samples instanceof Float32Array)) return;
    this.handlers.onLevel(meterLevel(rmsOf(data.samples)));
    const room = this.maxSamples - this.length;
    if (room <= 0) return;
    const resampled = this.resampler.process(data.samples).subarray(0, room);
    this.chunks.push(resampled);
    this.length += resampled.length;
    if (this.length >= this.maxSamples) this.handlers.onFull();
  }
}
