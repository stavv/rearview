import type { RunModel } from "../ai/run-model";
import { CoachFailure, classifyAiError } from "./errors";
import { buildMessages, responseSchema } from "./prompt";
import { interpretResponse, responseBody } from "./response";
import type { Coach } from "./types";

/** A coaching line is useless after the moment passed, so a slow call is abandoned. */
export const COACH_TIMEOUT_MS = 8000;

/**
 * Workers AI with JSON mode. `model` is a plain string because the dev model ID isn't in the
 * generated model list; the output is treated as untrusted either way.
 */
export function workersAiCoach(
  run: RunModel,
  model: string,
  timeoutMs: number = COACH_TIMEOUT_MS,
): Coach {
  return async (request) => {
    let timer: number | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(new CoachFailure("llm_timeout", "coaching call timed out")),
        timeoutMs,
      );
    });
    try {
      const output: unknown = await Promise.race([
        run(model, {
          messages: buildMessages(request),
          response_format: {
            type: "json_schema",
            json_schema: responseSchema(request.sections),
          },
          max_tokens: 200,
          temperature: 0.2,
        }),
        timeout,
      ]);
      return interpretResponse(responseBody(output), request.sections);
    } catch (error) {
      throw classifyAiError(error);
    } finally {
      clearTimeout(timer);
    }
  };
}
