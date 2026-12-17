import { describe, expect, it } from "vitest";
import { type AiWithGateway, gatewayRun } from "../../src/ai/gateway-run";

describe("gatewayRun", () => {
  it("sends every call through the gateway, with logs off", async () => {
    const calls: Parameters<AiWithGateway["run"]>[] = [];
    const ai: AiWithGateway = {
      async run(...args) {
        calls.push(args);
        return { response: "ok" };
      },
    };
    const run = gatewayRun(ai, "rearview-gw");
    expect(await run("@cf/some/model", { text: ["hi"] })).toEqual({
      response: "ok",
    });
    expect(calls).toEqual([
      [
        "@cf/some/model",
        { text: ["hi"] },
        { gateway: { id: "rearview-gw", collectLog: false } },
      ],
    ]);
  });

  it("fails each call clearly when the gateway ID is empty", async () => {
    const ai: AiWithGateway = {
      async run() {
        throw new Error("must not be called");
      },
    };
    await expect(gatewayRun(ai, "")("@cf/some/model", {})).rejects.toThrow(
      "AI_GATEWAY_ID is empty",
    );
  });
});
