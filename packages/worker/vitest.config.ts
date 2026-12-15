import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside workerd with the bindings from wrangler.jsonc.
// remoteBindings is off so tests never need a Cloudflare token or spend Neurons:
// code that calls Workers AI takes the model as a dependency and tests pass a fake.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
    }),
  ],
});
