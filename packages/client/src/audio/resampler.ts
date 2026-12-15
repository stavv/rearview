/** Output sample spans shorter than this count as complete (guards against float error). */
const EPSILON = 1e-9;

/**
 * Streaming resampler to a lower (or equal) rate. Each output sample is the average of the
 * input it covers, weighted by overlap: a box filter, which is enough anti-aliasing for
 * speech going to Whisper. State carries across calls, so chunk boundaries don't matter.
 */
export class Resampler {
  /** Input samples per output sample. */
  private readonly span: number;
  /** Input still needed to complete the current output sample. */
  private need: number;
  private sum = 0;

  constructor(inputRate: number, outputRate: number) {
    if (!(inputRate > 0 && outputRate > 0)) {
      throw new RangeError("sample rates must be positive");
    }
    this.span = inputRate / outputRate;
    this.need = this.span;
  }

  process(input: Float32Array): Float32Array {
    const output = new Float32Array(
      Math.ceil((input.length + this.span) / this.span),
    );
    let written = 0;
    for (const sample of input) {
      let left = 1;
      while (left > EPSILON) {
        const take = Math.min(left, this.need);
        this.sum += sample * take;
        this.need -= take;
        left -= take;
        if (this.need <= EPSILON) {
          output[written++] = this.sum / this.span;
          this.sum = 0;
          this.need = this.span;
        }
      }
    }
    return output.subarray(0, written);
  }
}
