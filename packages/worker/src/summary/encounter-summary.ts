import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import type {
  OverviewItem,
  Speaker,
  EncounterSummary as Summary,
  SummaryLine,
} from "@rearview/shared";
import { gatewayRun } from "../ai/gateway-run";
import type { RunModel } from "../ai/run-model";
import { type Pcm16, parseWav } from "../audio/wav";
import { audioKey, signatureKey } from "../config";
import { partsOf, wholeStop } from "../speakers/combined-audio";
import { type VoiceSources, voicesOfPart } from "../speakers/find-voices";
import { nameVoices } from "../speakers/naming";
import {
  SIGNATURE_VOICE,
  type VoiceSpan,
  voiceLines,
  voiceSamples,
} from "../speakers/voices";
import { fallbackGroups } from "./fallback";
import { groupPieces } from "./grouping";
import { byTime, linesOf, untranscribedLines } from "./lines";
import { writeOverview } from "./overview";
import { batchesOf, piecesOf } from "./pieces";
import type { EncounterLog, Group, Piece } from "./types";

export interface EncounterSummaryParams {
  encounterId: string;
  revision: number;
}

/**
 * Writes the summary for a lawyer: load-log → speakers → voices → overview → persist.
 * `speakers` separates the voices of the whole stop (with the voice signature in front), and
 * `voices` names them. If the whole stop is refused, `speakers-part-1..n` tries 5-minute parts;
 * if that fails too, `conversation-1..n` groups the words with the LLM alone, as before.
 * Each step is idempotent: loading reads, the model steps have no side effects, and persisting
 * keeps only the newest revision. Building lines from the step results is pure code.
 */
export class EncounterSummary extends WorkflowEntrypoint<
  Env,
  EncounterSummaryParams
> {
  override async run(
    event: WorkflowEvent<EncounterSummaryParams>,
    step: WorkflowStep,
  ): Promise<void> {
    const { encounterId, revision } = event.payload;
    const session = this.env.ENCOUNTER_SESSION.getByName(encounterId);

    const log = await step.do(
      "load-log",
      async (): Promise<EncounterLog | null> => {
        const result = await session.getLog(revision);
        // Copy out of the RPC result, which also carries a disposer and can't be a step result.
        return result === null
          ? null
          : {
              status: result.status,
              rows: result.rows.map((row) => ({ ...row })),
              words: result.words.map((word) => ({ ...word })),
              coaching: result.coaching.map((line) => ({ ...line })),
            };
      },
    );
    // A newer revision was requested while this one waited; it will cover everything.
    if (log === null) return;

    const spans = await this.findVoices(step, encounterId, revision, log);
    const timeline =
      spans === null
        ? await this.groupWords(step, encounterId, revision, log)
        : await this.linesByVoice(step, encounterId, revision, log, spans);

    let overview: OverviewItem[] | null;
    try {
      overview = await step.do(
        "overview",
        {
          retries: { limit: 3, delay: "10 seconds", backoff: "exponential" },
          timeout: "2 minutes",
        },
        () => writeOverview(this.runModel, this.env.LLM_MODEL, timeline),
      );
    } catch (error) {
      // Retries are used up: the conversation is complete without it; say the overview is missing.
      console.error(
        `Summary ${encounterId} r${revision}: the overview step failed`,
        error,
      );
      overview = null;
    }

    const summary: Summary = {
      encounterId,
      revision,
      partial: log.status === "interrupted",
      timeline,
      coaching: log.coaching,
      audio: log.rows.map((row) => ({
        seq: row.seq,
        startMs: row.tStartMs,
        endMs: row.tEndMs,
      })),
      written: overview !== null,
      overview: overview ?? [],
    };
    await step.do("persist", () => session.saveSummary(summary));
  }

  // Reads env per call, not when the Workflow is constructed.
  private readonly runModel: RunModel = (model, inputs) =>
    gatewayRun(this.env.AI, this.env.AI_GATEWAY_ID)(model, inputs);

  /**
   * Voice spans of the stop, or null when there is nothing to separate or separation failed.
   * The whole stop goes first: one file gives one voice number per person for the whole stop.
   */
  private async findVoices(
    step: WorkflowStep,
    encounterId: string,
    revision: number,
    log: EncounterLog,
  ): Promise<VoiceSpan[] | null> {
    const whole = wholeStop(log.rows);
    if (whole === null || log.words.length === 0) return null;
    const sources = this.voiceSources(encounterId);
    try {
      // No retry: a file refused for its size would be refused again. Parts are the retry.
      return await step.do(
        "speakers",
        { retries: { limit: 0, delay: "1 second" }, timeout: "10 minutes" },
        () => voicesOfPart(sources, whole, "v"),
      );
    } catch (error) {
      console.error(
        `Summary ${encounterId} r${revision}: separating voices of the whole stop failed; trying parts`,
        error,
      );
    }
    try {
      const spans: VoiceSpan[] = [];
      for (const [i, part] of partsOf(log.rows).entries()) {
        spans.push(
          ...(await step.do(
            `speakers-part-${i + 1}`,
            {
              retries: { limit: 1, delay: "10 seconds" },
              timeout: "5 minutes",
            },
            () => voicesOfPart(sources, part, `p${i + 1}v`),
          )),
        );
      }
      return spans;
    } catch (error) {
      console.error(
        `Summary ${encounterId} r${revision}: separating voices failed; the LLM groups the words instead`,
        error,
      );
      return null;
    }
  }

  private voiceSources(encounterId: string): VoiceSources {
    const readWav = async (key: string): Promise<Pcm16 | null> => {
      const object = await this.env.AUDIO.get(key);
      if (object === null) return null;
      const parsed = parseWav(new Uint8Array(await object.arrayBuffer()));
      if (!parsed.ok) {
        console.error(`Unreadable WAV ${key}: ${parsed.error}`);
        return null;
      }
      return parsed.value;
    };
    return {
      run: this.runModel,
      model: this.env.DIARIZE_MODEL,
      readSignature: () => readWav(signatureKey(encounterId)),
      readWindow: (seq) => readWav(audioKey(encounterId, seq)),
    };
  }

  /** Lines split where the voice changes; the LLM names each voice once. */
  private async linesByVoice(
    step: WorkflowStep,
    encounterId: string,
    revision: number,
    log: EncounterLog,
    spans: VoiceSpan[],
  ): Promise<SummaryLine[]> {
    const samples = voiceSamples(log.words, spans);
    let names: Record<string, Speaker>;
    try {
      names = await step.do(
        "voices",
        {
          retries: { limit: 2, delay: "5 seconds", backoff: "exponential" },
          timeout: "2 minutes",
        },
        () => nameVoices(this.runModel, this.env.LLM_MODEL, samples),
      );
    } catch (error) {
      // Retries are used up: the lines still split by voice; only the signature's voice is named.
      console.error(
        `Summary ${encounterId} r${revision}: naming voices failed`,
        error,
      );
      names = {};
    }
    return byTime([
      ...voiceLines(log.words, spans, { ...names, [SIGNATURE_VOICE]: "user" }),
      ...untranscribedLines(log.rows),
    ]);
  }

  /** Without voices: the LLM groups pieces of words into lines and names the speakers. */
  private async groupWords(
    step: WorkflowStep,
    encounterId: string,
    revision: number,
    log: EncounterLog,
  ): Promise<SummaryLine[]> {
    const grouped: { pieces: Piece[]; groups: Group[] }[] = [];
    for (const [i, pieces] of batchesOf(piecesOf(log.words)).entries()) {
      let groups: Group[];
      try {
        groups = await step.do(
          `conversation-${i + 1}`,
          {
            retries: { limit: 2, delay: "5 seconds", backoff: "exponential" },
            timeout: "2 minutes",
          },
          () => groupPieces(this.runModel, this.env.LLM_MODEL, pieces),
        );
      } catch (error) {
        // Retries are used up: split at pauses and name nobody. No words are lost.
        console.error(
          `Summary ${encounterId} r${revision}: grouping batch ${i + 1} failed`,
          error,
        );
        groups = fallbackGroups(pieces);
      }
      grouped.push({ pieces, groups });
    }
    return linesOf(grouped, log.rows);
  }
}
