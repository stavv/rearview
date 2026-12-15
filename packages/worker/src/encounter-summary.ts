import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import type { EncounterSummary as Summary } from "@rearview/shared";
import type { EncounterLog } from "./encounter-session";
import { timelineOf, type WrittenSummary, writeSummary } from "./summarize";

export interface EncounterSummaryParams {
  encounterId: string;
  revision: number;
}

/**
 * Writes the summary for a lawyer: load-log → summarize → persist. Each step is idempotent:
 * loading reads, summarizing has no side effects, and persisting keeps only the newest revision.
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
          : { status: result.status, rows: [...result.rows] };
      },
    );
    // A newer revision was requested while this one waited; it will cover everything.
    if (log === null) return;
    const timeline = timelineOf(log.rows);

    let written: WrittenSummary | null;
    try {
      written = await step.do(
        "summarize",
        {
          retries: { limit: 3, delay: "10 seconds", backoff: "exponential" },
          timeout: "2 minutes",
        },
        () =>
          writeSummary(
            (model, inputs) => this.env.AI.run(model, inputs),
            this.env.LLM_MODEL,
            timeline,
          ),
      );
    } catch (error) {
      // Retries are used up: keep the timeline, which needs no LLM, and say the lists are missing.
      console.error(
        `Summary ${encounterId} r${revision}: the LLM step failed`,
        error,
      );
      written = null;
    }

    const summary: Summary = {
      encounterId,
      revision,
      partial: log.status === "interrupted",
      timeline,
      written: written !== null,
      questionsAsked: written?.questionsAsked ?? [],
      answersGiven: written?.answersGiven ?? [],
      possibleIssues: written?.possibleIssues ?? [],
    };
    await step.do("persist", () => session.saveSummary(summary));
  }
}
