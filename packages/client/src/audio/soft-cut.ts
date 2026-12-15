export interface SoftCutOptions {
  sampleRate: number;
  minMs: number;
  targetMs: number;
  maxMs: number;
  /** Length of one loudness frame. */
  frameMs: number;
}

export const DEFAULT_SOFT_CUT: Omit<SoftCutOptions, "sampleRate"> = {
  minMs: 4000,
  targetMs: 5000,
  maxMs: 6000,
  frameMs: 20,
};

/** Two frames this close in loudness count as equally quiet (digital silence, flat noise). */
const LOUDNESS_TIE = 1e-6;

/**
 * Picks where to end a window: the middle of the quietest short frame between minMs and maxMs.
 * Among equally quiet frames, the one closest to targetMs wins. Returns a sample index.
 * If `samples` is shorter than minMs, the whole buffer is the window.
 */
export function chooseCut(
  samples: Float32Array,
  options: SoftCutOptions,
): number {
  const { sampleRate } = options;
  const minSample = msToSamples(options.minMs, sampleRate);
  const maxSample = Math.min(
    samples.length,
    msToSamples(options.maxMs, sampleRate),
  );
  const targetSample = msToSamples(options.targetMs, sampleRate);
  const frame = Math.max(1, msToSamples(options.frameMs, sampleRate));
  if (maxSample - minSample < frame) return Math.min(samples.length, maxSample);

  let bestCut = targetSample;
  let bestLoudness = Number.POSITIVE_INFINITY;
  for (let start = minSample; start + frame <= maxSample; start += frame) {
    const loudness = rms(samples, start, frame);
    const cut = start + Math.floor(frame / 2);
    const quieter = loudness < bestLoudness - LOUDNESS_TIE;
    const tiedButCloser =
      Math.abs(loudness - bestLoudness) <= LOUDNESS_TIE &&
      Math.abs(cut - targetSample) < Math.abs(bestCut - targetSample);
    if (quieter || tiedButCloser) {
      bestLoudness = loudness;
      bestCut = cut;
    }
  }
  return bestCut;
}

export function rms(samples: Float32Array, start: number, length: number) {
  let sum = 0;
  for (let i = start; i < start + length; i++) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  return Math.sqrt(sum / length);
}

export function msToSamples(ms: number, sampleRate: number): number {
  return Math.round((ms * sampleRate) / 1000);
}
