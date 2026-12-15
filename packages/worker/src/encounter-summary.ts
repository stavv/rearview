import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";

export interface EncounterSummaryParams {
  encounterId: string;
  revision: number;
}

/** Writes the summary for a lawyer: load-log → summarize → persist. Implemented in track A. */
export class EncounterSummary extends WorkflowEntrypoint<
  Env,
  EncounterSummaryParams
> {
  override async run(
    _event: WorkflowEvent<EncounterSummaryParams>,
    _step: WorkflowStep,
  ): Promise<void> {
    throw new Error("EncounterSummary is not implemented yet");
  }
}
