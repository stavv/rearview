# Rearview

A private voice coach for a police traffic stop, built on Cloudflare.

> **A hobby project, built as a take-home assignment for a job application at Cloudflare.** Not a product or a legal service, and not tested in a real stop. Inspired by the song [“Lights In My Rearview”](https://www.youtube.com/watch?v=8VH6Z_sjxCQ) by AMXXR.

> **Legal information, not legal advice.** Rearview is not a lawyer and does not replace one. It covers one jurisdiction (New York City) and traffic stops only.

**Demo:** https://rearview.stav-mir.workers.dev (Google sign-in; open it on a phone).

During a stop, Rearview listens and gives the driver short, calm lines: what they can say, based on their rights. After the stop, it writes a summary for a lawyer: the whole conversation with who spoke and when, and an overview of questions, answers and possible issues. Every line can be checked against the stored audio.

## The problem

- **People don't know their rights.** Most people aren't lawyers, and the stress (especially with lights in your rearview) makes it harder to think.
- **Only one side records.** The officer wears a body camera; the driver doesn't. The officer controls when the camera is on, and the police decide whether to release the footage.
- **Memory fades.** Afterwards, people can't recall exactly what was said, and that is what a lawyer needs.

What Rearview does:

- **Talks only to the user**, never to the officer. A phone that talks to the officer can make things worse.
- **Hands-free:** one tap on Start, one confirmed Stop. In between, the screen can look like a music player.
- **Answers from a curated corpus only**, and cites the rule it used. When nothing fits, it stays silent. It never makes up law.
- **Never loses what was recorded**, even if the connection drops.

## Architecture

```mermaid
flowchart LR
    Phone["PWA on the phone<br/>mic → 5 s WAV windows<br/>IndexedDB buffer"]
    subgraph CF["Cloudflare (one Worker deploy)"]
        Worker["Worker<br/>static assets + API<br/>Firebase token check"]
        Session["EncounterSession<br/>Durable Object (SQLite)<br/>one per stop"]
        Account["UserAccount<br/>Durable Object<br/>one per user"]
        Summary["EncounterSummary<br/>Workflow"]
        AI["Workers AI via AI Gateway<br/>Whisper + Llama + nova-3<br/>+ bge embeddings"]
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
| LLM | Workers AI: `Llama 3.3 70B` for per-turn coaching and the summary. `Whisper large-v3-turbo` for speech-to-text. Deepgram `nova-3` (`diarize`) separates the voices for the summary. |
| Workflow / coordination | Durable Objects (one per stop, one per user) and a Workflow for the summary |
| User input (voice) | The PWA records the stop and streams the audio over a WebSocket |
| Memory / state | SQLite in each Durable Object (the incident log, speaker labels, summary revisions). R2 keeps the audio. The phone keeps the voice signature (IndexedDB). |

## How it works

- **Audio in windows.** The phone cuts the audio into ~5 s WAV windows at quiet points and keeps each one until the server confirms it is stored in R2.
- **Coaching per turn.** `Whisper` transcribes each window. A ~1 s pause ends a speaking turn. The turn is embedded, Vectorize finds the closest corpus sections (plus keyword matches), and `Llama` answers with one cited line or nothing.
- **Who said what.** At setup the user reads 5 short lines (their voice signature). After the stop, `nova-3` separates the voices of the whole stop with the signature in front, so the user's voice is known; the LLM names the other voices from what they said.
- **Summary.** A Workflow with named, idempotent steps builds the conversation from the stored words and writes the overview. Each overview item points at a real line.
- **AI Gateway.** Every Workers AI call goes through one gateway, with a spending cap and logs off. A lint rule blocks direct calls.

Details: [docs/architecture.md](docs/architecture.md), [docs/flow.md](docs/flow.md) (sequence diagrams), [docs/user-story.md](docs/user-story.md).

## Reliability

- **No lost audio.** Every window stays on the phone until the server acks it. After a reconnect, missing windows are resent in order and duplicates are ignored.
- **Abandoned stops close themselves** as `interrupted` after 2 minutes without audio and are still summarized. Late audio is stored and the summary runs again.
- **Failures are announced, never silent.** If speech-to-text, the LLM or the AI quota fails, the audio is still archived and the phone shows one fixed safe line.
- **Speakers are never guessed.** Unclear lines stay `unattributed`.

## Tradeoffs

- **Batch speech-to-text on 5 s windows, not streaming:** streaming costs about 18 times more. The price is latency: a line comes after the turn ends.
- **Voices are separated once, after the stop:** `nova-3` needs long audio to tell voices apart and costs about 10 times `Whisper`, so live coaching labels speakers from text.
- **A Durable Object per stop, not a shared database:** one writer holds the WebSocket and the stop's data, so ordering, deduplication and the timeout need no locks. The cost: nothing can query across stops, so each user needs their own Durable Object to list their stops.
- **Matching by meaning, not only keywords:** officers don't say the tags ("mind if I take a look inside?"), so each turn is embedded and looked up in Vectorize. The cost: one more AI call before every coaching line, in Neurons and latency. Keyword matches still cover a slow or failed lookup.

## Limitations

- **Small corpus:** 30 hand-written sections for NYC, checked once against their sources.
- **No coaching voice in the web app:** WebKit mutes the mic when the page speaks, so lines show on screen. A native app wouldn't have this problem.
- **Voice round-trip latency has not been measured yet.**
- **Voice separation was tested with synthetic voices only.**
- **Tested on one iPhone, not in a real stop.**
- **Recording legality is out of scope:** recording is always on.

More: [Known limits](docs/architecture.md#known-limits).

## Develop

Run, test and deploy: [docs/dev-guide.md](docs/dev-guide.md). CI runs lint, typecheck, tests and the client build on every push and pull request.
