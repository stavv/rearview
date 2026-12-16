import type { RunModel } from "../ai/run-model";
import type { Pcm16 } from "../audio/wav";
import {
  type AudioPart,
  layoutOf,
  partAudio,
  type ReadWindow,
} from "./combined-audio";
import { diarize } from "./nova";
import { type VoiceSpan, voiceSpans } from "./voices";

/** What a speaker-separation call needs. The Workflow reads from R2; tests pass fakes. */
export interface VoiceSources {
  run: RunModel;
  model: string;
  /** The stop's copy of the voice signature; null when there is none. */
  readSignature(): Promise<Pcm16 | null>;
  readWindow: ReadWindow;
}

/**
 * Voice spans of one part: signature, gap and the part's windows go to the model as one file.
 * Voice labels start with `prefix`, so separate parts never share a label. Throws on any failure.
 */
export async function voicesOfPart(
  sources: VoiceSources,
  part: AudioPart,
  prefix: string,
): Promise<VoiceSpan[]> {
  const signature = await sources.readSignature();
  const audio = partAudio(part, signature, sources.readWindow);
  const [words] = await Promise.all([
    diarize(sources.run, sources.model, audio.stream),
    audio.done,
  ]);
  return voiceSpans(words, part, layoutOf(signature), prefix);
}
