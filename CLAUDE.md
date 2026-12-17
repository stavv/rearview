# CLAUDE.md — Rearview (know-your-rights voice coach)

A general guide: what the app is, the rules that don't change, and how to work here. Design detail lives in `docs/`; this file only points to it.

## What this is

During a police traffic stop, Rearview listens to the encounter and **coaches the user privately** through one earbud: short, calm lines to say and de-escalation reminders, based on the rights in one chosen jurisdiction. After the stop, it writes a summary the user can give to a real lawyer.

It is the optional take-home assignment for Cloudflare's **Senior Systems Engineer, Zaraz & Tagging** role. All four requirements must be clearly present: an **LLM** (Llama 3.3 on Workers AI), **coordination** (Workers, Durable Objects, Workflows), **voice input** (the PWA), and **memory/state** (SQLite in Durable Objects, audio in R2). Deliverable: a public GitHub repo. AI-assisted coding is allowed, but the prompt history must be submitted (see below).

## Product rules (non-negotiable)

- **Speak only to the user, never to the officer.** No output aimed at the officer, no arguing, no "lawyer voice". A phone talking back can make a stop worse.
- **Legal information, not legal advice.** A short disclaimer in the UI and README. Never claim to be a lawyer.
- **Answer from the curated corpus only** (`content/{jurisdiction}`) and cite the section used. If the corpus doesn't cover it, stay silent: no filler lines. Never invent law.
- **Safety, briefly:** never coach physical resistance (even to a search that seems unlawful) or arguing; challenge it later through a lawyer. The "stay calm, hands visible" reminder is only in the start and failure lines, not in every coaching line.
- **Short output:** at most 1–2 sentences per turn during a live stop.
- **v1 scope: New York City, traffic stops only.** Rights come from three levels (federal, NY State, NYC), and each corpus section is tagged with its level and source. Adding a jurisdiction means adding content, with no code changes.
- **Hands-free:** a tap on Start, a confirmed Stop, and nothing in between. No text input. The web app shows coaching on screen (on iPhone, speech mutes the mic) and the user only glances at it; a native app would speak into one earbud.
- **Accounts:** Google sign-in is required before Start, but Start never waits for the network. The WebSocket opens with a single-use ticket, never a token in the URL. See [docs/architecture.md](docs/architecture.md#accounts).
- **Never lose what was recorded.** Audio stays on the phone until the server confirms it is stored. A stop that goes silent closes as `interrupted` after a configured timeout and is still summarized; late audio is still stored and the summary is re-run.
- **Keep recording when AI fails.** If STT, the LLM or the AI quota fails, keep archiving audio and give the user one static safe line, once per kind of failure.
- **Never guess who spoke.** Unclear lines are `unattributed`.
- **Recording is always on.** Recording legality is out of scope (README limitations, one line).

## Docs

- [docs/user-story.md](docs/user-story.md): the stop from the user's side (screens, what they hear).
- [docs/architecture.md](docs/architecture.md): components, data model, accounts, models, free plan limits, "later" items.
- [docs/flow.md](docs/flow.md): sequence diagrams of the calls between components.

Design decisions go in these docs, not here.

## Stack and conventions

- **TypeScript** everywhere. Wrangler for dev and deploy. Biome for lint and format.
- **Repo layout:** plain npm workspaces.
  - `packages/shared`: types used by both sides, consumed as TS source.
  - `packages/worker`: Worker, Durable Objects, Workflow, adapters, tests. Its wrangler config also serves the client build as static assets, so there is one deploy.
  - `packages/client`: the PWA. No frontend framework unless it clearly earns its place.
  - `content/{jurisdiction}`: the corpus.
  - Strict settings in `tsconfig.base.json`; package tsconfigs differ only in libs/types.
- **Durable Objects are SQLite-backed** (`new_sqlite_classes`). Use typed RPC between the Worker and DOs where practical.
- **Workflow steps are named and idempotent.** No side effects outside `step.do`.
- **Model IDs and timeouts are config values**, not hard-coded strings. Check the Workers AI catalog and docs before relying on a model's ID, input format or Free-plan status.
- **Few dependencies.** Approved: `firebase` (client, auth only) and `jose` (Worker). Ask before adding others.
- **No secrets in the repo.** Use `wrangler secret` and `.dev.vars` (gitignored). Never put an auth token in a URL.
- **Prefer the official Cloudflare docs** (developers.cloudflare.com) over memory. Cloudflare APIs change often.

## Budget

Stay on the **Workers Free plan**. Workers AI's 10,000 Neurons/day is the limit that bites: keep prompts tight, cache where you can. Numbers are in [docs/architecture.md](docs/architecture.md#free-plan-limits-and-cost).

## Quality bar

The role is backend and reliability focused. Reviewers look for:

- A README with the problem, an architecture diagram, run and deploy steps, tradeoffs, limitations, the disclaimer, the measured voice round-trip latency, and the demo URL.
- Tests (Vitest + `@cloudflare/vitest-pool-workers`) for DO state changes, retrieval and Workflow steps.
- CI on push: lint, typecheck, tests, client build (`.github/workflows/ci.yml`). Run `npx biome ci .` and the tests before calling work done.

## How to work

- Before large changes, propose a short plan and wait for approval.
- One branch per change, with a meaningful name. Small, reviewable commits with clear messages. Don't push without asking.
- When this file conflicts with a quick hack, follow this file and say so.
- **Prompt history** is required by the assignment. After each meaningful session, append to `PROMPTS.md` (repo root): the date, the goal, and the key prompts, verbatim or lightly trimmed. Write prompts to be read by reviewers.
