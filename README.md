# Rearview

A private voice coach for a police traffic stop, built on Cloudflare.

> **A hobby project, built as a take-home assignment for a job application at Cloudflare.** Not a product or a legal service, and not tested in a real stop. Inspired by the song [“Lights In My Rearview”](https://www.youtube.com/watch?v=8VH6Z_sjxCQ) by AMXXR.

During a stop, Rearview listens to the encounter and speaks short, calm lines into **one earbud**, only to the driver: what they can say, and reminders to stay safe. After the stop, it writes a summary that the driver can give to a lawyer: the whole conversation with who spoke and when, and an overview of questions, answers and possible issues. Every line can be checked against the stored audio.

> **Legal information, not legal advice.** Rearview is not a lawyer and does not replace one. It covers one jurisdiction (New York City) and traffic stops only.

## The problem

A traffic stop is stressful, and most people don't remember their rights in the moment. Reading a phone during a stop is not safe, and a phone that talks to the officer can make things worse. Afterwards, people often can't recall exactly what was said, and that is what a lawyer needs.

Rearview:

- **Speaks only to the user**, never to the officer, and only through an earbud.
- **Stays hands-free.** One tap on Start, one confirmed Stop. In between the screen looks like a music player.
- **Answers from a curated corpus only** and cites the rule it used. When nothing fits, it uses a fixed safe line. It never makes up law.
- **Never loses what was recorded**, even if the phone dies or the connection drops.

## Architecture

```mermaid
flowchart LR
    Phone["PWA on the phone<br/>mic → 5 s WAV windows<br/>IndexedDB buffer"]
    subgraph CF["Cloudflare (one Worker deploy)"]
        Worker["Worker<br/>static assets + API<br/>Firebase token check"]
        Session["EncounterSession<br/>Durable Object (SQLite)<br/>one per stop"]
        Account["UserAccount<br/>Durable Object<br/>one per user"]
        Summary["EncounterSummary<br/>Workflow"]
        AI["Workers AI<br/>Whisper + Llama"]
        R2[("R2<br/>audio archive")]
    end
    Phone -- "HTTPS (Bearer token)" --> Worker
    Phone <-- "WebSocket (single-use ticket)<br/>audio, acks, coaching" --> Session
    Worker --> Session
    Worker --> Account
    Worker -- "playback" --> R2
    Session -- "store window" --> R2
    Session -- "STT per window,<br/>LLM per turn" --> AI
    Session -- "start (revision n)" --> Summary
    Summary -- "load log / save summary" --> Session
    Summary -- "group lines,<br/>write overview" --> AI
```

| Assignment requirement | Where |
|---|---|
| LLM | Workers AI: Llama in JSON mode for per-turn coaching and the summary. Whisper large-v3-turbo for speech-to-text. |
| Workflow / coordination | Durable Objects (one per stop, one per user) and a Workflow for the summary |
| User input (voice) | The PWA records the driver and the officer and streams the audio over a WebSocket |
| Memory / state | SQLite in each Durable Object: the incident log, speaker labels, summary revisions. R2 keeps the audio. |

Details: [docs/architecture.md](docs/architecture.md) (components and data model), [docs/flow.md](docs/flow.md) (sequence diagrams), [docs/user-story.md](docs/user-story.md).

### One audio window, end to end

1. The phone cuts the audio into windows of about 5 s, ending at the quietest point between 4 and 6 s. Each window is a complete 16 kHz mono WAV file. It is saved to IndexedDB **before** it is sent.
2. The Durable Object hashes the window, stores it in R2 (R2 checks the hash), writes a log row, and only then sends `ack`. The phone deletes its copy only after the ack.
3. After the ack, Whisper transcribes the window, with 0.5 s of the previous window prepended for context. A word is kept only if its midpoint falls inside this window, so words are never doubled or lost at the cuts.
4. A pause of about 1 s ends a speaking turn. The LLM is called once per turn. It labels the speaker and picks one of: nothing, a cited corpus section, or a fixed safe line.

### Reliability

- **No lost audio.** The phone keeps every window until the server acks it. After a dropped connection it reconnects with a fresh single-use ticket and resends what is missing, in order. The server ignores duplicates.
- **Abandoned stops close themselves.** Each window resets a 2-minute alarm. If it fires, the stop becomes `interrupted` and is summarized with what arrived. `interrupted` is not final: late windows are still stored and the summary runs again as a new revision (`{id}-r{n}`). An older revision never replaces a newer one.
- **Failures are announced, never silent.** If speech-to-text, the LLM or the daily quota fails, the audio is still archived and the phone speaks one fixed safe line. The phone also warns on its own when acks stop or the mic stops.
- **Idempotent Workflow steps:** `load-log`, `conversation-1..n`, `overview` (both retried with backoff), `persist`. If grouping fails, lines are split at pauses with no speaker named. If the overview fails, the summary is saved with the full conversation and `written: false`.
- **The AI never writes what was said.** The summary's lines are built from the stored words. The LLM only decides where lines end and who spoke, and each overview item points at a real line.
- **Speakers are never guessed.** A line is `unattributed` unless the words make the speaker clear.

## Run locally

You need:

- Node 26 (see `.nvmrc`).
- A Cloudflare account with a `workers.dev` subdomain (Workers & Pages → **Your subdomain**). Run `npx wrangler login` once. Workers AI always runs remotely, even in local dev, and uses your daily Neurons.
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

`wrangler dev` keeps local stops, audio and summaries in `packages/worker/.wrangler/state`. To start clean, for example after the summary format changes, stop `wrangler dev` first, then run:

```bash
npm run dev:reset
```

This deletes only local dev data. The deployed Worker is not touched.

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

- **Worker tests** run inside workerd with `@cloudflare/vitest-plugin`. They cover the token check, tickets, window storage and deduplication, the timeout alarm and `interrupted` stops, overlap stitching, turn detection, coaching and its failure modes, the summary Workflow (with its LLM step mocked), and the Stops, summary and audio routes. Remote bindings are off and Workers AI is faked, so the tests need no Cloudflare token and spend no Neurons.
- **Client tests** cover the WAV encoder, the soft cut, the resampler, response parsing, reconnect backoff, alerts and the playback helpers.
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs lint, typecheck (including a check that the generated Worker types are current), tests and the client build on every push to `main` and on every pull request.

## Deploy

One-time setup:

```bash
cd packages/worker && npx wrangler r2 bucket create rearview-audio
```

In Firebase, add `rearview.<your-subdomain>.workers.dev` to **Authentication → Settings → Authorized domains**.

Build the client (it reads `packages/client/.env`), then deploy the Worker with your project ID:

```bash
npm run build -w @rearview/client
```

```bash
cd packages/worker && npx wrangler deploy --var FIREBASE_PROJECT_ID:your-project-id
```

**Demo:** not deployed yet.

## Tradeoffs

- **Batch speech-to-text on 5 s windows, not streaming.** Whisper turbo costs about 47 Neurons per audio minute, so about 200 minutes a day fit in the Free plan. Streaming STT (nova-3) costs about 18 times more. The price is latency: a coaching line comes after the turn ends and its window is transcribed.
- **A Durable Object per stop.** It gives one writer, the live WebSocket and the database in one place, so deduplication, ordering and the timeout need no locks. Speech-to-text, the LLM and storage sit behind small adapters; the session does not.
- **Plain keyword lookup for the corpus.** One city and one scenario make a small corpus, so tags are enough, free and easy to test. Vectorize would replace one function in a production system.
- **The model picks, the code writes.** For safe lines the LLM returns an ID, and the code speaks the fixed text. A section line must cite a section that was offered, and it is cut to two sentences. Anything else counts as a failure.
- **Status lives in one place.** The user's account stores only which stops they own. Status and summary state are read from each stop's Durable Object, so the two can't disagree.

## Limitations

- **The corpus is small and hand-written:** 25 short sections (federal, New York State, NYC), each checked against its source on one date ([SOURCES.md](content/us-ny-nyc/SOURCES.md)). Laws change; it is not kept up to date on its own.
- **Recording legality** is out of scope for this demo: recording is always on.
- **Voice round-trip latency has not been measured yet.**
- **Speaker labels come from the LLM's reading of context**, so many lines stay `unattributed`. A voice signature (diarization) is planned for later.
- **English only.** Whisper runs with `language: "en"`.
- **Some state lives only in memory.** The current turn and the transcription overlap are kept in Durable Object memory. If the object restarts mid-stop, coaching context is lost, and a window whose transcription never ran shows as "audio not transcribed" (its audio is still stored).
- **Mobile browsers may suspend the mic** when the phone locks or the tab goes to the background, especially iOS Safari. The phone announces this when it happens.
- **Not yet tested on a real phone** or with a real stop.
- **Sharing a stop** is shown in the stop menu but not built yet.

## Repository layout

```
packages/shared   Types and the wire protocol used by both sides
packages/worker   The Worker. One job per file, grouped by area:
  src/http          router, one file per route, token checks
  src/session       the EncounterSession Durable Object and its parts (tickets, windows,
                    transcription, coaching, summary scheduling, deletion)
  src/summary       the summary Workflow: pieces, grouping, lines, overview
  src/coach         the live coaching prompt, response checks, Workers AI call
  src/speech        Whisper, words, turns
  src/corpus        corpus types, parsing, lookup
  src/account       the UserAccount Durable Object
  src/audio, lib    WAV handling, small shared helpers
  test/             the same folders as src
packages/client   The PWA (no framework), served by the Worker as static assets:
  src/api           server calls, response parsers, Firebase sign-in
  src/sync          the WebSocket link, local buffer, resends
  src/recording     one stop from Start to Stop
  src/audio         capture, windows, WAV, speech, summary playback
  src/screens       one folder or file per screen
  src/ui            shared building blocks
content/          The corpus, one folder per jurisdiction
docs/             Architecture, data flow, user story
```
