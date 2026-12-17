# Rearview

A private voice coach for a police traffic stop, built on Cloudflare.

> **A hobby project, built as a take-home assignment for a job application at Cloudflare.** Not a product or a legal service, and not tested in a real stop. Inspired by the song [“Lights In My Rearview”](https://www.youtube.com/watch?v=8VH6Z_sjxCQ) by AMXXR.

During a stop, Rearview listens to the encounter and gives the driver short, calm lines: what they can say, and reminders to stay safe. The goal is a voice in **one earbud**. The web app shows the lines on screen for now (see [Limitations](#limitations)). After the stop, it writes a summary that the driver can give to a lawyer: the whole conversation with who spoke and when, and an overview of questions, answers and possible issues. Every line can be checked against the stored audio.

> **Legal information, not legal advice.** Rearview is not a lawyer and does not replace one. It covers one jurisdiction (New York City) and traffic stops only.

## The problem

A traffic stop is stressful, and most people don't remember their rights in the moment. Reading a phone during a stop is not safe, and a phone that talks to the officer can make things worse. Afterwards, people often can't recall exactly what was said, and that is what a lawyer needs.

Rearview:

- **Talks only to the user**, never to the officer: through an earbud in a native app, on screen in the web app.
- **Stays hands-free.** One tap on Start, one confirmed Stop. In between the screen looks like a music player.
- **Tells your voice from the officer's.** You read one fixed phrase once (your voice signature). After the stop, the summary uses it to mark your lines.
- **Answers from a curated corpus only** and cites the rule it used. When nothing fits, it stays silent. It never makes up law.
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
        AI["Workers AI<br/>Whisper + Llama + nova-3<br/>+ bge embeddings"]
        R2[("R2<br/>audio archive")]
        Vectorize[("Vectorize<br/>corpus section IDs")]
    end
    Phone -- "HTTPS (Bearer token)" --> Worker
    Phone <-- "WebSocket (single-use ticket)<br/>audio, acks, coaching" --> Session
    Worker --> Session
    Worker --> Account
    Worker -- "playback" --> R2
    Session -- "store window" --> R2
    Session -- "STT per window,<br/>embed + LLM per turn" --> AI
    Session -- "closest sections" --> Vectorize
    Session -- "start (revision n)" --> Summary
    Summary -- "load log / save summary" --> Session
    Summary -- "separate voices,<br/>name them,<br/>write overview" --> AI
    Summary -- "read windows<br/>+ signature" --> R2
```

| Assignment requirement | Where |
|---|---|
| LLM | Workers AI: Llama 3.3 70B for per-turn coaching and the summary (JSON mode, except the overview). Whisper large-v3-turbo for speech-to-text. Deepgram nova-3 (`diarize`) separates the voices for the summary. |
| Workflow / coordination | Durable Objects (one per stop, one per user) and a Workflow for the summary |
| User input (voice) | The PWA records the driver and the officer and streams the audio over a WebSocket |
| Memory / state | SQLite in each Durable Object: the incident log, speaker labels, summary revisions. R2 keeps the audio and each stop's copy of the voice signature. The phone keeps the voice signature (IndexedDB). |

Details: [docs/architecture.md](docs/architecture.md) (components and data model), [docs/flow.md](docs/flow.md) (sequence diagrams), [docs/user-story.md](docs/user-story.md).

### One audio window, end to end

1. The phone cuts the audio into windows of about 5 s, ending at the quietest point between 4 and 6 s. Each window is a complete 16 kHz mono WAV file. It is saved to IndexedDB **before** it is sent.
2. The Durable Object hashes the window, stores it in R2 (R2 checks the hash), writes a log row, and only then sends `ack`. The phone deletes its copy only after the ack.
3. After the ack, Whisper transcribes the window, with 0.5 s of the previous window prepended for context. A word is kept only if its midpoint falls inside this window, so words are never doubled or lost at the cuts.
4. A pause of about 1 s ends a speaking turn. The turn is embedded, and Vectorize returns the corpus sections closest in meaning (keyword matches it missed are added, up to 4 in all). The LLM is called once per turn with them. It labels the speaker and picks one of: nothing, or a cited corpus section. If the lookup found no section, the JSON schema offers only "nothing".

### Who said what

Whisper gives words and times, not voices. When the officer and the driver talk without a pause, one piece of text holds both voices, and an LLM reading only text can't split it. So the summary separates voices from the audio:

1. **Voice signature.** At setup, the user reads 5 short fixed lines (about 12–14 s), teleprompter style: the line being read moves on at a pause, judged on the phone from the mic level. The server checks it with Whisper: at least 80% of the phrase's words, in order. It is stored on the phone only, because each phone's mic hears a voice differently. Start stays locked until this phone has one. Each stop gets a copy, which is deleted with the stop.
2. **One file per stop.** The Workflow streams the signature, 1 s of silence, and every window in time order into one WAV (a missing window becomes silence, so times still match) and sends it to nova-3 with `diarize`. Each word gets a voice number, the same number for the same person across the whole stop.
3. **Names.** The voice that read the signature is the user. The signature's own words are cut by time, so they never appear. The LLM names each other voice once (`officer`, `user` or `unattributed`) from what it said.
4. **Lines.** Whisper's words are placed on the voice that spoke at their midpoint, and a line ends where the voice changes or after a 1.5 s pause.

If nova-3 refuses the whole stop, the Workflow tries 5-minute parts, each with the signature in front. If that fails too, it falls back to the LLM grouping words by reading the text alone.

### Reliability

- **No lost audio.** The phone keeps every window until the server acks it. After a dropped connection it reconnects with a fresh single-use ticket and resends what is missing, in order. The server ignores duplicates.
- **Abandoned stops close themselves.** Each window resets a 2-minute alarm. If it fires, the stop becomes `interrupted` and is summarized with what arrived. `interrupted` is not final: late windows are still stored and the summary runs again as a new revision (`{id}-r{n}`). An older revision never replaces a newer one.
- **Failures are announced, never silent.** If speech-to-text, the LLM or the daily quota fails, the audio is still archived and the phone shows one fixed safe line: "Coaching is unavailable. Rearview is still recording. Stay calm and keep your hands visible." The phone also warns on its own when acks stop or the mic stops.
- **Idempotent Workflow steps:** `load-log`, `speakers` (then `speakers-part-1..n` if needed), `voices`, `overview`, `persist`; `conversation-1..n` only without voices. The model steps are retried with backoff, except the whole-stop `speakers`, whose retry is the parts. If naming the voices fails, the lines still split by voice and only the user's voice is named. If grouping fails, lines are split at pauses with no speaker named. If the overview fails, the summary is saved with the full conversation and `written: false`.
- **The AI never writes what was said.** The summary's lines are built from the stored words. The LLM only decides where lines end and who spoke, and each overview item points at a real line.
- **Speakers are never guessed.** A line is `user` when its voice matched the signature. Other voices are named only when what they said makes it clear; otherwise they stay `unattributed`.

## Run locally

You need:

- Node 26 (see `.nvmrc`).
- A Cloudflare account with a `workers.dev` subdomain (Workers & Pages → **Your subdomain**). Run `npx wrangler login` once. Workers AI and Vectorize always run remotely, even in local dev; Workers AI uses your daily Neurons.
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

- **Worker tests** run inside workerd with `@cloudflare/vitest-plugin`. They cover the token check, tickets, window storage and deduplication, the timeout alarm and `interrupted` stops, overlap stitching, turn detection, coaching and its failure modes, the summary Workflow (with its model steps mocked), the voice signature check and upload, the combined audio file, voice spans and lines, the corpus lookup (by meaning, with its keyword fallback) and the index plan, and the Stops, summary and audio routes. Remote bindings are off and Workers AI and Vectorize are faked, so the tests need no Cloudflare token and spend no Neurons.
- **Client tests** cover the WAV encoder, the soft cut, the resampler, response parsing, reconnect backoff, alerts and the playback helpers.
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs lint, typecheck (including a check that the generated Worker types are current), tests and the client build on every push to `main` and on every pull request.

## Deploy

One-time setup:

```bash
cd packages/worker && npx wrangler r2 bucket create rearview-audio
```

Every Workers AI call goes through an AI Gateway. In the dashboard (**AI → AI Gateway**), create one named as `AI_GATEWAY_ID` in `wrangler.jsonc` (`rearview-gw`) and give it a spending policy to cap the cost. Calls from the Worker need no extra auth.

The corpus index. Create the metadata index before any vectors go in, or filtering by jurisdiction won't work:

```bash
cd packages/worker && npx wrangler vectorize create rearview-corpus --dimensions=768 --metric=cosine
```

```bash
cd packages/worker && npx wrangler vectorize create-metadata-index rearview-corpus --property-name=jurisdiction --type=string
```

Fill the index, now and after every corpus change. It embeds only new or changed sections and deletes removed ones. Vectorize applies the changes in the background, which can take a few minutes:

```bash
npm run index-corpus -w @rearview/worker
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

- **Voices are separated once, after the stop.** nova-3 costs $0.0052 per audio minute, about 10 times Whisper (about 470 Neurons per minute, so a 10-minute stop uses about half of the 10,000 free daily Neurons). It needs a long stretch of audio to tell voices apart: in a test, 12 s of two voices came back as one voice. So live coaching keeps Whisper on 5 s windows, and only the summary uses nova-3, on the whole stop.
- **Batch speech-to-text on 5 s windows, not streaming.** Whisper turbo costs about 47 Neurons per audio minute, so about 200 minutes a day fit in the free daily Neurons; past that, calls are paid from the AI Gateway's credits, up to its cap. Streaming STT (nova-3) costs about 18 times more. The price is latency: a coaching line comes after the turn ends and its window is transcribed.
- **A Durable Object per stop.** It gives one writer, the live WebSocket and the database in one place, so deduplication, ordering and the timeout need no locks. Speech-to-text, the LLM and storage sit behind small adapters; the session does not.
- **Vectorize for the corpus, keywords kept.** Officers don't say the tags ("mind if I take a look inside?" has no "search"), so each turn is embedded (`bge-base-en-v1.5`) and Vectorize finds the closest sections. Curated keyword matches are added after them, so a stale or empty index loses nothing, and if the embedding or Vectorize fails or is slower than `CORPUS_LOOKUP_TIMEOUT_MS` (3 s, a config value), the keyword lookup is used alone (logged). Vectorize holds only IDs; the text stays in the bundled corpus, reviewed in git, so the index can't serve another version of a rule. The cost is one small embedding call per turn and some latency. One index serves every jurisdiction, filtered by metadata, so a new jurisdiction is still only content plus `npm run index-corpus`.
- **Only cited lines, no filler.** The LLM can only say nothing or cite a section it was offered; the schema lists only those section IDs. A section answer with no ID counts as silence. The line is cut to two sentences. Anything else counts as a failure. An earlier version also let the LLM pick fixed "stay calm" lines when no section fit. It picked them so often that they buried the useful lines, so they were dropped. The safety reminder now lives in the start line and in every failure line.
- **Status lives in one place.** The user's account stores only which stops they own. Status and summary state are read from each stop's Durable Object, so the two can't disagree.

## Limitations

- **The corpus is small and hand-written:** 25 short sections (federal, New York State, NYC), each checked against its source on one date ([SOURCES.md](content/us-ny-nyc/SOURCES.md)). Laws change; it is not kept up to date on its own.
- **Recording legality** is out of scope for this demo: recording is always on.
- **Voice round-trip latency has not been measured yet.**
- **Voice separation was tested with synthetic voices only.** With a signature in front, every driver turn matched the signature, and a different voice never matched it. Real voices in a car (road noise, the officer outside the window) will be harder. A speaker change can still land a few words early or late.
- **A signature recorded at home may not match the same voice in the car.** Then the user's lines come from another voice number, and the LLM names that voice from what it said.
- **nova-3's largest accepted file isn't documented.** A long stop that is refused is sent in 5-minute parts; the logs will show the real limit.
- **The voice signature is personal data.** It stays on the phone, is copied to each stop only for its summary, and is deleted with the stop or the account.
- **English only.** Whisper runs with `language: "en"`.
- **Some state lives only in memory.** The current turn and the transcription overlap are kept in Durable Object memory. If the object restarts mid-stop, coaching context is lost, and a window whose transcription never ran shows as "audio not transcribed" (its audio is still stored).
- **No coaching voice in the web app.** On iPhone (Safari and Chrome), on-device speech mutes the microphone about 2 s after it starts, and the mic stays dead after that, so the rest of the stop would be lost. The web app therefore shows every line on screen and logs it, and never speaks during a stop: as a short toast on the music player (Covert mode on, the default), or in big text on the coaching screen (Covert mode off). Settings shows this as "Coaching on screen". Trying to turn it off shows a short notice, "Coaching voice is not available in the web app. For now, coaching shows on screen.", and the switch stays on. The notice is kept short on purpose; the reason is here. A native iOS app can speak and record at once, and can keep recording with the screen locked; the backend would not change.
- **Mobile browsers may suspend the mic** when the phone locks, the tab goes to the background, or another app takes the audio (a call, Siri). The web app does not yet notice a muted mic or reopen it.
- **Tested on one iPhone only** (iPhone 13 mini, Chrome), not in a real stop.
- **Sharing a stop** is shown in the stop menu but not built yet.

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
  scripts           index-corpus: fills the Vectorize index from content/
  src/account       the UserAccount Durable Object
  src/audio, lib    WAV handling, small shared helpers
  test/             the same folders as src
packages/client   The PWA (no framework), served by the Worker as static assets:
  src/api           server calls, response parsers, Firebase sign-in
  src/sync          the WebSocket link, local buffer, resends
  src/recording     one stop from Start to Stop
  src/signature     the voice signature, stored on the phone
  src/audio         capture, windows, WAV, speech, summary playback
  src/screens       one folder or file per screen
  src/ui            shared building blocks
content/          The corpus, one folder per jurisdiction
docs/             Architecture, data flow, user story
```
