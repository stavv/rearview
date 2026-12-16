# CLAUDE.md — Rearview (know-your-rights voice coach)
 
> Working name: **Rearview**. Rename freely.
 
## What this is
 
An AI-powered app built on Cloudflare for the optional take-home assignment in my application to Cloudflare's **Senior Systems Engineer, Zaraz & Tagging** role (Lisbon/London). Finishing the assignment fast-tracks the application.
 
During a police stop, Rearview listens to the encounter and **coaches the user privately**, ideally through one earbud. It gives short, calm, accurate lines to say and de-escalation reminders, all based on the rights that apply in one chosen jurisdiction. After the stop, it produces a written summary of the encounter that the user can give to a real lawyer.
 
### Assignment requirements (all four must be clearly present)
1. **LLM**: Llama 3.3 on Workers AI (recommended), or an external LLM
2. **Workflow / coordination**: Workflows, Workers, or Durable Objects
3. **User input via chat or voice**: Pages or Realtime
4. **Memory or state**
 
Deliverable: a public GitHub repo URL. AI-assisted coding is allowed, **but the prompt history has to be submitted**. See "Prompt history" below.
 
## Product rules (non-negotiable)
 
- **Rearview speaks only to the user, never to the officer.** No output aimed at the officer, no arguing, no "lawyer voice" directed at police. A phone talking back can make a stop worse.
- **Legal information, not legal advice.** Show a short disclaimer in the UI and README. Never claim to be a lawyer.
- **Answer from the curated corpus only.** The LLM answers from the jurisdiction's content in `content/` and cites the section it used. If the corpus doesn't cover the question, stay silent: no filler lines (they buried the useful ones). The start line and every failure line carry the safety reminder. Never invent law.
- **Safety first in every response:** stay calm, keep hands visible, don't physically resist even if a search seems unlawful, and challenge it later through a lawyer.
- **Short output.** At most 1–2 sentences per turn during a live stop. The user is stressed and listening, not reading.
- **One jurisdiction for v1: New York City** (`content/us-ny-nyc`), **traffic stops only** (the name: a rearview mirror). Street stops are out of scope. The rights that apply there come from three levels: US federal (constitution and case law), New York State law, and NYC rules for the NYPD. Each corpus section is tagged with its level and source. Design so that adding a jurisdiction means adding content, with no code changes.
- **Hands-free during the stop.** v1 starts with a tap on Start and ends with a confirmed Stop (there is no pause); in between the user never interacts with the app and talks only to the officer. Rearview listens and coaches. A native app would speak into one earbud. The web app shows coaching on screen, because on iPhone speech mutes the mic. The user only glances at it. There is no text input.
- **Never lose what was recorded.** Every audio window is kept on the device until the server confirms it is stored. If no window arrives for 2 minutes (a config value), the server closes the encounter as `interrupted` and summarizes what it has. `interrupted` is not final: windows that arrive later are still stored and the summary is re-run.
- **Never guess who spoke.** Transcript lines whose speaker isn't clear are marked `unattributed`.
- **Recording is always on.** Recording legality is deliberately out of scope (interview demo); the README's limitations section says so in one line.
 
## Docs

- [docs/user-story.md](docs/user-story.md): the stop from the user's side.
- [docs/architecture.md](docs/architecture.md): components, what each owns, data model, "later" items.
- [docs/flow.md](docs/flow.md): sequence diagrams of the calls between components.

Keep these in sync with decisions; keep this file short.
 
## Stack & conventions
 
- **TypeScript** everywhere. Wrangler for dev and deploy (`wrangler dev`, `wrangler deploy`).
- **Repo layout:** plain npm workspaces (no Turborepo). `packages/shared` (types used by both sides, consumed as TS source), `packages/worker` (Worker, DOs, Workflow, adapters, tests; its wrangler config serves the client build as static assets, so there is one deploy), `packages/client` (the PWA). Corpus in `content/{jurisdiction}` at the root. Strict settings in `tsconfig.base.json`; the worker and client tsconfigs differ only in their libs/types.
- Use **SQLite-backed** Durable Objects (`new_sqlite_classes` in the wrangler config). The Free plan only supports SQLite-backed DOs.
- Use typed RPC between the Worker and the DO where practical.
- Workflow steps must be **idempotent** and named. No side effects outside `step.do`.
- No secrets in the repo. Use `wrangler secret` and `.dev.vars` (gitignored).
- Keep the dependency count low. No frontend framework unless it clearly earns its place. Approved: `firebase` (client, auth only) and `jose` (Worker).
- **Accounts:** Firebase Auth, Google sign-in only (Apple needs a paid developer account). The Worker verifies the Firebase ID token with `jose`; the token's user ID owns each stop and keys a per-user Durable Object that holds "Stops". The WebSocket is opened with a short-lived, single-use ticket, never with the token in the URL. The client ships as a PWA. **Sign-in is required**: it happens once during setup, and Start is only offered to a signed-in user, so every stop has an owner. **Start never waits for the network**: the client makes the stop ID itself and records at once. v1 assumes the phone has a connection when Start is tapped. See [docs/architecture.md](docs/architecture.md#accounts).
 
## Models (Workers AI)
 
- Dev: a small, cheap model such as `@cf/meta/llama-3.1-8b-instruct` to save quota.
- Demo: Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`). **Verify the exact ID and that it's available on the Free plan in the Workers AI model catalog.** Some models moved to paid-only in 2026.
- Speech-to-text: `@cf/openai/whisper-large-v3-turbo` (batch only; input `audio` as base64; output has `segments[].words[]` with timestamps). Supported containers and max size aren't documented; confirm WAV with a real call.
- JSON mode (`response_format: { type: "json_schema", json_schema }`) is listed for both `llama-3.3-70b-instruct-fp8-fast` and `llama-3.1-8b-instruct` (not the 8B `-fast` variant). No streaming with it, and it can fail with `JSON Mode couldn't be met`: treat that as an LLM failure.
- Make the model ID a config value (env var), not a hard-coded string.
 
## Budget / free-tier limits
 
Stay on the **Workers Free plan** unless the limits get in the way. Paid is $5/month.
- Workers AI: **10,000 Neurons/day**. This is the limit that will bite. On Free, the account hits a hard cap with no overage. Cache aggressively, use the small model in dev, and keep prompts tight.
  - Whisper turbo: $0.000513/audio min ≈ 47 Neurons/min, so ~200 min of transcription/day before any LLM calls. nova-3 WebSocket: 836 Neurons/min.
- Workers: 100k requests/day, 10 ms CPU per request. Static assets are free.
- Durable Objects (SQLite): free with limits. Hitting a limit causes errors, not charges.
- Workflows: free; instance state is kept for about 3 days on Free.
- R2: free tier for storage and operations; check limits before demo load.
 
## Quality bar (what reviewers will look for)
 
This role is backend and reliability focused (Go/Rust/TS, on-call, staged rollouts). Show that:
- [ ] `README.md` covers the problem, architecture diagram, how to run locally, how to deploy, tradeoffs, limitations, and the disclaimer
- [ ] Tests (Vitest + `@cloudflare/vitest-pool-workers`) for DO state transitions, the retrieval step, and the Workflow steps
- [ ] Error handling: LLM timeout, quota exhausted, or STT failure: keep archiving audio and speak a static safe line once
- [ ] Voice round-trip latency is measured and noted in the README
- [ ] Deployed demo URL in the README
- [ ] CI: lint, typecheck, and tests on push (GitHub Actions)
 
## Prompt history
 
The assignment requires submitting the prompt history.
- Keep a `PROMPTS.md` at the repo root. After each meaningful session, append the date, the goal, and the key prompts used, verbatim or lightly trimmed.
- Make prompts deliberate and readable. Reviewers will see them.
 
## Working agreements for Claude
 
- Before large changes, propose a short plan and wait for approval.
- Make small, reviewable commits with clear messages. Don't push without asking.
- Prefer the official Cloudflare docs (developers.cloudflare.com) over memory for API details. Cloudflare APIs change often.
- When a requirement here conflicts with a quick hack, follow this file and mention the conflict.
 
## Open decisions
 
- [x] Jurisdiction for v1: New York City (federal + NY State + NYC levels)
- [x] Voice path: browser mic → WebSocket → DO → Whisper (see docs/architecture.md)
- [x] Retrieval: Vectorize (section IDs only; text stays in the bundled corpus), keyword/tag matches added and used alone if Vectorize fails (see docs/architecture.md)
- [x] Where the summary goes: in the client, which lists the user's stops and opens each one's summary
- [x] Timeout before the DO closes a silent encounter as `interrupted`: 2 minutes without a window, as a config value
 
