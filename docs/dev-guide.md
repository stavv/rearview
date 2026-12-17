# Dev guide

How to run, test and deploy Rearview, and where the code lives. What the parts do is in [architecture.md](architecture.md).

## Run locally

You need:

- Node 26 (see `.nvmrc`).
- A Cloudflare account with a `workers.dev` subdomain (Workers & Pages → **Your subdomain**). Run `npx wrangler login` once. Workers AI and Vectorize always run remotely, even in local dev, so local dev uses real Neurons.
- A Firebase project with **Authentication → Google** sign-in turned on, and a Web app.

```bash
npm ci
```

Create `packages/worker/.dev.vars` with your Firebase project ID:

```
FIREBASE_PROJECT_ID=your-project-id
```

Copy `packages/client/.env.example` to `packages/client/.env` and fill in the Firebase web config.

Start the Worker (API, Durable Objects, Workflow) on port 8787:

```bash
cd packages/worker && npx wrangler dev
```

Start the client with hot reload on port 5173. Vite sends `/api` and the WebSocket to port 8787:

```bash
npm run dev -w @rearview/client
```

Open http://localhost:5173 on your computer. A phone needs HTTPS for the mic, so test phones against the deployed Worker.

### Reset local data

`wrangler dev` keeps local stops, audio and summaries in `packages/worker/.wrangler/state`. To start clean (for example after the summary format changes), stop `wrangler dev`, then run:

```bash
npm run dev:reset
```

This deletes local dev data only. The deployed Worker is not touched.

### Trying the voice signature screen without checks

Set `SIGNATURE_CHECK` to `"off"` in `packages/worker/wrangler.jsonc` and deploy. Then any recording that isn't too short or quiet is accepted, with no Whisper call and no daily limit. Set it back to `"on"` before merging.

## Tests and CI

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
npm test
```

- **Worker tests** run inside workerd with `@cloudflare/vitest-plugin`. They cover the token check, tickets, window storage and deduplication, the timeout alarm and `interrupted` stops, overlap stitching, turn detection, coaching and its failure modes, the summary Workflow (model steps mocked), the voice signature check and upload, the combined audio file, voice spans and lines, the corpus lookup (by meaning, with the keyword fallback) and the index plan, the AI Gateway helper, and the Stops, summary and audio routes. Remote bindings are off, and Workers AI and Vectorize are faked, so the tests need no Cloudflare token and spend no Neurons.
- **Client tests** run without a DOM. They cover the WAV encoder, the soft cut, the resampler, response parsing, reconnect backoff, alerts, the voice signature line steps and the playback helpers.
- **Lint** is Biome. A Biome plugin (`biome-plugins/ai-through-gateway.grit`) flags any direct `AI.run` call, so every Workers AI call goes through the AI Gateway.
- **CI** ([ci.yml](../.github/workflows/ci.yml)) runs lint, typecheck (including a check that the generated Worker types are current), tests and the client build on every push to `main` and every pull request.

## Deploy

One-time setup:

```bash
cd packages/worker && npx wrangler r2 bucket create rearview-audio
```

Create an AI Gateway in the dashboard (**AI → AI Gateway**) named as `AI_GATEWAY_ID` in `wrangler.jsonc` (`rearview-gw`), and give it a spending policy. Calls from the Worker need no extra auth.

Create the corpus index. Create the metadata index before any vectors go in, or filtering by jurisdiction won't work:

```bash
cd packages/worker && npx wrangler vectorize create rearview-corpus --dimensions=768 --metric=cosine
```

```bash
cd packages/worker && npx wrangler vectorize create-metadata-index rearview-corpus --property-name=jurisdiction --type=string
```

In Firebase, add `rearview.<your-subdomain>.workers.dev` to **Authentication → Settings → Authorized domains**.

Fill the index, now and after every corpus change. It embeds only new or changed sections and deletes removed ones. Vectorize applies the changes in the background, which can take a few minutes:

```bash
npm run index-corpus -w @rearview/worker
```

Build the client (it reads `packages/client/.env`), then deploy the Worker with your project ID:

```bash
npm run build -w @rearview/client
```

```bash
cd packages/worker && npx wrangler deploy --var FIREBASE_PROJECT_ID:your-project-id
```

## Repository layout

```
packages/shared   Types and the wire protocol used by both sides
packages/worker   The Worker. One job per file, grouped by area:
  src/http          router, one file per route, token checks
  src/session       the EncounterSession Durable Object and its parts (tickets, windows,
                    transcription, coaching, summary scheduling, deletion)
  src/summary       the summary Workflow: pieces, grouping, lines, overview
  src/speakers      voice separation: the combined audio, nova-3, voices, naming
  src/signature     the voice signature check
  src/coach         the live coaching prompt, response checks, Workers AI call
  src/speech        Whisper, words, turns
  src/corpus        corpus types, parsing, lookup by meaning (Vectorize) and by keyword
  src/ai            the AI Gateway helper
  src/account       the UserAccount Durable Object
  src/audio, lib    WAV handling, small shared helpers
  scripts           index-corpus: fills the Vectorize index from content/
  test/             the same folders as src
packages/client   The PWA (no framework), served by the Worker as static assets:
  src/api           server calls, response parsers, Firebase sign-in
  src/sync          the WebSocket link, local buffer, resends
  src/recording     one stop from Start to Stop
  src/signature     the voice signature, stored on the phone, and its line steps
  src/audio         capture, windows, WAV, speech, summary playback
  src/screens       one folder or file per screen
  src/ui            shared building blocks
content/          The corpus, one folder per jurisdiction
biome-plugins/    Custom lint rules
docs/             Architecture, data flow, user story, this guide
```
