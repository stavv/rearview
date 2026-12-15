/*
 * The few AudioWorkletGlobalScope globals the capture processor uses. The DOM lib doesn't
 * describe this scope, and this folder is compiled without it.
 */

interface WorkletMessageEvent {
  readonly data: unknown;
}

interface WorkletMessagePort {
  onmessage: ((event: WorkletMessageEvent) => void) | null;
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
}

declare abstract class AudioWorkletProcessor {
  readonly port: WorkletMessagePort;
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;
