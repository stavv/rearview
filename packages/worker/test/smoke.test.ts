import { SELF } from "cloudflare:test";
import { expect, it } from "vitest";

it("runs inside workerd and reaches the Worker", async () => {
  const response = await SELF.fetch("https://rearview.test/");
  expect(response.status).toBe(404);
});
