import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import type {
  OverviewItem,
  EncounterSummary as Summary,
} from "@rearview/shared";
import type { RunModel } from "../ai/run-model";
import { fallbackGroups } from "./fallback";
import { groupPieces } from "./grouping";
import { linesOf } from "./lines";
import { writeOverview } from "./overview";
import { batchesOf, piecesOf } from "./pieces";
import type { EncounterLog, Group, Piece } from "./types";

export interface EncounterSummaryParams {
  encounterId: string;
  revision: number;
}

/**
 * Writes the summary for a lawyer: load-log → conversation-1..n → overview → persist.
 * Each step is idempotent: loading reads, the LLM steps have no side effects, and persisting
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
    const run: RunModel = (model, inputs) => this.env.AI.run(model, inputs);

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
          () => groupPieces(run, this.env.LLM_MODEL, pieces),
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
    const timeline = linesOf(grouped, log.rows);

    let overview: OverviewItem[] | null;
    try {
      overview = await step.do(
        "overview",
        {
          retries: { limit: 3, delay: "10 seconds", backoff: "exponential" },
          timeout: "2 minutes",
        },
        () => writeOverview(run, this.env.LLM_MODEL, timeline),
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
}
