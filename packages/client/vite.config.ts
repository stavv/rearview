import { defineConfig } from "vite";

export default defineConfig({
  server: {
    // `wrangler dev` serves the API and the WebSocket on 8787.
    proxy: {
      "/api": { target: "http://localhost:8787", ws: true },
    },
  },
  build: {
    outDir: "dist",
    rolldownOptions: {
      input: { index: "index.html", sw: "src/sw/sw.ts" },
      output: {
        // The service worker must sit at the site root (its scope) under a stable name.
        entryFileNames: (chunk) =>
          chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js",
      },
    },
  },
});
