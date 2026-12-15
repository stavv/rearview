import { summaryInstanceId } from "../config";

/** Delay before retrying a Workflow create() that failed. */
export const SUMMARY_RETRY_MS = 10_000;

type SummaryWorkflow = Env["ENCOUNTER_SUMMARY"];

/** Stores the next revision before create(), so a retry with the same ID is harmless. */
export async function requestSummary(
  storage: DurableObjectStorage,
  workflow: SummaryWorkflow,
): Promise<void> {
  const row = storage.sql
    .exec<{ encounter_id: string; summary_revision: number }>(
      `UPDATE encounter SET summary_revision = summary_revision + 1, needs_summary = 0
       RETURNING encounter_id, summary_revision`,
    )
    .one();
  await startWorkflow(
    storage,
    workflow,
    row.encounter_id,
    row.summary_revision,
  );
}

/** Starts the revision's Workflow; on failure the alarm retries soon. */
export async function startWorkflow(
  storage: DurableObjectStorage,
  workflow: SummaryWorkflow,
  encounterId: string,
  revision: number,
): Promise<void> {
  try {
    await workflow.create({
      id: summaryInstanceId(encounterId, revision),
      params: { encounterId, revision },
    });
  } catch (error) {
    if (!isAlreadyExists(error)) {
      console.error(
        `Starting summary revision ${revision} failed; retrying`,
        error,
      );
      await retrySoon(storage);
      return;
    }
  }
  storage.sql.exec(
    "UPDATE encounter SET started_revision = max(started_revision, ?)",
    revision,
  );
}

async function retrySoon(storage: DurableObjectStorage): Promise<void> {
  const retryAt = Date.now() + SUMMARY_RETRY_MS;
  const current = await storage.getAlarm();
  if (current === null || current > retryAt) await storage.setAlarm(retryAt);
}

/** Workflows reject a reused instance ID with `instance.already_exists`. */
function isAlreadyExists(error: unknown): boolean {
  return error instanceof Error && error.message.includes("already_exists");
}
