import type { RunModel } from "./run-model";

/**
 * The one Workers AI call used here, with the gateway option (also met by the Node proxy).
 * A function property, not a method, so the real binding's `run` is checked strictly against it.
 */
export interface AiWithGateway {
  run: (
    model: string,
    inputs: Record<string, unknown>,
    options: { gateway: { id: string; collectLog: boolean } },
  ) => Promise<unknown>;
}

/**
 * Every Workers AI call goes through the AI Gateway `gatewayId`: its spending policy caps the
 * cost. Logs are off, so the gateway never stores what was said during a stop.
 * A missing gateway ID fails each call with a clear message, not at construction: a Durable
 * Object that can't call AI must still store the audio.
 */
export function gatewayRun(ai: AiWithGateway, gatewayId: string): RunModel {
  return async (model, inputs) => {
    if (gatewayId.trim() === "") {
      throw new Error(
        "AI_GATEWAY_ID is empty: set it to the AI Gateway's name",
      );
    }
    return ai.run(model, inputs, {
      gateway: { id: gatewayId, collectLog: false },
    });
  };
}
