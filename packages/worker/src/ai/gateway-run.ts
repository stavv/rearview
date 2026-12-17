import type { RunModel } from "./run-model";

/** The one Workers AI call used here, with the gateway option (also met by the Node proxy). */
export interface AiWithGateway {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options: { gateway: { id: string; collectLog: boolean } },
  ): Promise<unknown>;
}

/**
 * Every Workers AI call goes through the AI Gateway `gatewayId`: its spending policy caps the
 * cost. Logs are off, so the gateway never stores what was said during a stop.
 */
export function gatewayRun(ai: AiWithGateway, gatewayId: string): RunModel {
  return (model, inputs) =>
    ai.run(model, inputs, { gateway: { id: gatewayId, collectLog: false } });
}
