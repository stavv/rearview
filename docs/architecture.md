# Architecture

The logical components and what each one owns, then how v1 implements them. For the order of calls between them, see [flow.md](flow.md). For the user's view, see [user-story.md](user-story.md).

## Logical components

```mermaid
flowchart TD
    Client["Client<br/>(browser)"]
    Edge["Edge / API<br/>(stateless)"]
    Session["Session<br/>(stateful, one per encounter)"]

    subgraph Processing["Processing"]
        direction TB
        STT["Speech-to-text"]
        LLM["LLM"]
        Job["Background job<br/>(summary)"]
    end

    subgraph Data["Data"]
        direction TB
        DB[("Session database")]
        Blob[("Blob storage<br/>(audio)")]
        Corpus[("Corpus<br/>(read-only)")]
    end

    Client <-->|"requests + live connection"| Edge
    Edge <--> Session
    Session --> Processing
    Session --> Data
```

Not drawn, to keep the diagram readable: the background job reads the log from the session and calls the LLM; audio playback goes from Edge / API straight to blob storage.

## v1 implementation (Cloudflare)

| Logical component | Cloudflare v1 |
|---|---|
| Client | Static assets served by the Worker |
| Edge / API | Worker |
| Session + session database | Durable Object (SQLite-backed) |
| Background job | Workflow |
| Speech-to-text | Workers AI: Whisper large-v3-turbo |
| LLM | Workers AI: Llama 3.3 70B |
| Blob storage | R2 (private bucket) |
| Corpus | Files in `content/{jurisdiction}`, bundled; Vectorize index of section IDs for lookup by meaning, keyword/tag lookup kept |
| Identity | Firebase Auth (Google sign-in); ID token verified in the Worker with `jose` |
| User account ("Stops") | Durable Object per user ID |

**Where the code abstracts the provider, and where it doesn't.** Speech-to-text, the LLM and blob storage sit behind small adapters (model IDs are config values), so they can be swapped. The session does not: the Durable Object gives one writer per encounter, the live connection and the database in the same place, and abstracting that would mean rebuilding it badly. On another provider it becomes a sticky session plus a per-session lock and a database.

## Components

### Client
- **Screens:** sign-in (Google), Voice signature (right after sign-in; also from Settings and from the locked Home), Home (Start button, a tip on where to put the phone, status line "Mic ready · New York City · Traffic stops"), a menu with Stops, Settings and Account, Stops (past stops: "Summary ready" / "Interrupted"), Settings (how the app works: Coaching — Covert mode, Coaching on screen; This phone — Voice signature, Home Screen status; Where — jurisdiction), Account (who you are: Google account, sign out, delete account and all stops), and the recording screen (music player or coaching screen, by Covert mode). The Coaching voice screen still exists but nothing links to it. See [user-story.md](user-story.md).
- **Covert mode** (Settings switch, stored on the device, on by default) picks the recording screen at Start:
  - **On:** the screen looks like a music player, so it doesn't draw the officer's attention, and lines show as toasts. Only its Pause button works, and it is the way to end the stop: it asks "Stop playback?" with *Keep playing* / *Stop*. There is no real pause.
  - **Off:** the coaching screen. It shows "Recording · m:ss" and the latest line in big text ("REARVIEW TO YOU · m:ss", the text, then its source or failure reason), kept until the next line. Quiet lines ("Still listening.") go to a small status line under the top row instead, so a heartbeat never hides coaching; the next line of any kind clears it. A Stop button opens a sheet with *Keep recording* / *Stop and save*. No toasts.
  - Neither screen has text input.
- **Coaching voice:** a screen (not linked from anywhere) lists the phone's English `speechSynthesis` voices, with a speed setting (slower, normal, faster) and a "Play sample" button. The choice is stored on the device. It is not used during a stop while coaching is on screen.
- **Local buffer:** each window is saved on the device before it is sent and deleted only when the session acks it. After a reconnect, unacked windows are resent in `seq` order.
- **Audio capture:** collects raw PCM and wraps each window in a WAV header (16 kHz mono), sent over the live connection. Each window is a complete file.
- **Soft cut:** windows aim for 5 s and end at the quietest moment between 4 and 6 s. Windows don't overlap and have no gaps.
- **Output:** the web app shows every line on screen (a toast, or the coaching screen's big line) and logs it to the console; it never speaks during a stop. On iPhone, on-device speech (`speechSynthesis`) mutes the microphone about 2 s after it starts, and the mic stays dead after that, so speaking would lose the rest of the stop. Settings shows "Coaching on screen" as a switch that can't be turned off; trying explains that a voice needs the native app. The first line after Start is always a calming one ("Stay calm, keep your hands visible. Rearview is listening."). *Later:* a native app that speaks into the earbud while it records.
- **Voice signature:** the user reads 5 short fixed lines (`SIGNATURE_LINES` in `packages/shared`), one at a time. While recording, only the current line shows; the user taps Next after each, and Done on the last ends the recording. Back shows the previous line again (the recording keeps going; a line read twice still passes). Moving on by hand, not by pause detection, works the same for slow and fast readers. Recordings are 6–45 s (`SIGNATURE_MIN_MS`, `SIGNATURE_MAX_MS`). The server checks the recording (`POST /api/signature/check`): too short (under 6 s) or too quiet is refused without calling Whisper; otherwise Whisper must hear at least 80% of the phrase's words in order. It stores nothing. Each user gets 5 checks that reach Whisper per UTC day (counted in their `UserAccount` DO), because each one spends the shared Workers AI quota. A check whose Whisper call fails is given back. After 5, or when the daily Workers AI allowance is used up, it answers 429, and the phone says "Try again in a moment, or later." with Try again (re-sends the recording, kept while the screen is open) and Later, instead of blaming the connection. `SIGNATURE_CHECK` (`on` or `off`) can turn the check off: then any recording that isn't too short or quiet is accepted, with no Whisper call and no daily count. It is for trying the screen; production runs `on`. The client keeps an accepted recording in IndexedDB on this phone, per user ID (each phone's mic hears a voice differently). Home locks Start ("Record your voice signature to start.") until this phone has one. Recording again keeps the old one until the new one is accepted. When a stop's socket first opens, the client gives the stop a copy (`PUT /api/encounters/{id}/signature`); a failure is retried with backoff (up to 5 tries within about a minute, again on each new connection); it is not sent after Stop.
- **Where to put the phone:** the web app never speaks during a stop, so the Start screen tells the user to keep the phone in sight. The text follows Covert mode: "Put the phone where you can glance at it. Coaching shows as short notes." (on) or "Put the phone in a mount you can see. Coaching shows in big text." (off). It never blocks Start.
- **Heartbeat and failure alerts** are generated on the client, so they still work when the backend stalls.
- **Stops:** lists the user's past encounters and opens each one's summary. The list comes from the user's account (see [Accounts](#accounts)), so it comes back on a new phone.
- **Mic unavailable at Start:** the session doesn't start, and the client says so on screen.
- **Known risk:** mobile browsers (iOS Safari especially) may suspend the mic when the phone locks or the tab is backgrounded.

*v1:* `AudioWorklet` for capture (not `MediaRecorder`: its timeslice chunks aren't independently decodable, only the first carries the WebM header); Web Audio loudness for the soft cut, no VAD library; toasts for output (`speechSynthesis` only for the voice sample); IndexedDB for the local buffer; a best-effort flush on `pagehide`. Wake Lock API: taken on Start, released on Stop; the browser drops it whenever the page is hidden, so it is taken again on `visibilitychange` while the session is active. No frontend framework.

### Edge / API
- Routes requests and the live connection to the right session.
- Serves the client.
- **The only way to read audio** from blob storage; the storage is never public.

*v1:* a Worker.

### Session
- One per encounter, single writer. Holds the live connection for the stop.
- For each window: hashes it, stores it in blob storage, writes its log row, acks it, then transcribes it and merges the transcript into the row. The ack never waits for speech-to-text, so a slow or failed transcription never looks like a lost connection, and the audio is archived either way.
- Ignores a window whose `seq` it already stored (resends after a reconnect).
- **Watches the client:** each stored window resets an alarm to now + 2 minutes (a config value), so the deadline always counts from the last sign of life. If the alarm fires, it closes the encounter as `interrupted` and starts the summary with what it has. A WebSocket that closes without a Stop doesn't close the encounter: the client may reconnect, so the alarm decides. A confirmed Stop closes it at once.
- **`interrupted` is not final.** Windows that arrive after the timeout (resent from the client's buffer) are still stored, and the summary is re-run to include them. The summary Workflow's steps are idempotent, so re-running it is safe.
- Detects the end of a speaking turn (~1 s pause after speech) and calls the LLM once per turn.
- Sends coaching lines and per-window acks to the client.
- Starts the background job when the encounter ends.
- **Deletes the stop** when its owner asks (not while it is `open`): it refuses new windows, waits for uploads already in progress, then deletes every R2 object under `encounters/{id}/` (listed page by page), then the alarm, then all its storage. It keeps only a small "deleted" marker, so the ID can't be created again by a phone that resends old audio. A summary job still running after that finds no log and saves nothing.

*v1:* the `EncounterSession` Durable Object with its SQLite database and WebSocket.

### Session database: the incident log

| Field | Meaning |
|---|---|
| `seq` | Window number within the encounter |
| `t_start`, `t_end` | The window's own range, in ms from encounter start (no overlap) |
| `overlap_ms` | Audio prepended from the previous window for STT |
| `blob_key` | `encounters/{id}/{seq}.wav` |
| `sha256` | Hash of the stored file |
| `text` | Merged transcript for this window; null until transcribed (stays null if STT fails) |
| `speaker` | `user` / `officer` / `unattributed`, as labeled during the stop |

Each transcribed word is also kept with its start and end time from encounter start. The summary groups these words into conversation lines across window edges.

Each coaching line sent to the phone is also kept, with its time (the end of the turn it answered), its text and its citation. The summary shows these lines between the spoken lines. They have no audio of their own.

Plus encounter metadata: start/end, status (`open` / `closed` / `interrupted`), officer name/badge/agency, location.

### Speech-to-text
- Batch transcription per window, with word-level timestamps.
- The session sends ~0.5 s of the previous window in front of each window (never stored) and keeps only words whose midpoint falls in the window's own range. See [flow.md](flow.md#2-one-audio-window).
- Transcript parsing lives behind one adapter.

*v1:* `@cf/openai/whisper-large-v3-turbo`. `audio` as base64; output `segments[].words[]` with `start`/`end` in seconds. Keep `vad_filter` off (its timestamps may be relative to the trimmed audio; undocumented). Supported containers and max size aren't documented: confirm WAV with a real call.

### LLM
- Called once per speaking turn: labels speakers from context and returns a 1–2 sentence coaching line with a corpus citation, or nothing. The JSON schema offers only the section IDs the lookup found; with none found, it offers only "nothing". There are no filler lines: fixed "stay calm" lines buried the useful ones in testing.
- Writes the summary in the background job.

*v1:* `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. The 8B model planned for dev (`@cf/meta/llama-3.1-8b-instruct`) was retired on 2026-05-30. Per-turn output uses JSON mode (`response_format` with a JSON Schema); no streaming with JSON mode. If the call fails with `JSON Mode couldn't be met` or times out, labels stay `unattributed` and that turn gets no coaching line. The server sends `degraded`, and the phone gives the one static safe line ("Coaching is unavailable. Rearview is still recording. Stay calm and keep your hands visible."), once per kind of failure.

### Blob storage: the audio archive
- Non-overlapping windows at `encounters/{id}/{seq}.wav`; concatenated, they are the full stop.
- The stop's copy of the voice signature at `encounters/{id}/signature.wav`. Under the stop's prefix, so deleting the stop deletes it. The audio route serves numbered windows only.
- Written during the stop, so the audio survives a lost phone. Private; read only through the Edge / API.

*v1:* R2.

### Corpus
- Per-jurisdiction content. Adding a jurisdiction means adding content, no code changes.
- **Retrieval: Vectorize, then keywords.** Each turn is embedded (`EMBED_MODEL`, `bge-base-en-v1.5`, 768 dimensions) and the index `rearview-corpus` returns the nearest sections of the stop's jurisdiction (top 4, cosine score at least 0.6). Keyword/tag matches it missed are added after them, up to 4 in all, so a curated tag is never lost. If the embedding or the query fails or is slower than `CORPUS_LOOKUP_TIMEOUT_MS` (3 s for now, not yet measured), the keyword lookup is used alone and the failure is logged. A timed-out lookup is not cancelled, so its embedding call (a few Neurons) is still spent.
- **What the index holds:** one vector per section, ID `{jurisdiction}:{sectionId}`, metadata `jurisdiction` (a metadata index, so queries filter by it) and `hash` (of the model and the embedded text). The text stays in the bundled corpus, so the index can't serve a rule that git doesn't have. `npm run index-corpus -w @rearview/worker` fills it from every `content/*/corpus.json`: it embeds only new or changed sections and deletes the vectors of removed ones, so running it twice changes nothing. Adding a jurisdiction is still only content, plus running the script.
- **Tests** use a fake index and a fake embedding; Vectorize has no local simulation.

*v1:* files in `content/us-ny-nyc` (New York City). Each section is tagged with its level (`federal`, `state`, `city`) and its source, so a coaching line can cite exactly which rule it used.

### Background job: the summary
- Named, idempotent steps: `load-log` → `speakers` → `voices` → `overview` (questions, answers, possible issues, each pointing at a line) → `persist`. A retry never writes the summary twice. See [flow.md](flow.md#5-end-of-encounter).
- **`speakers`:** streams one WAV (the signature, 1 s of silence, then every window in time order; a missing window becomes silence of its length) into `@cf/deepgram/nova-3` with `diarize: true`. Each word gets a voice number, the same for one person across the whole stop. The number that read at least 75% of the signature's words is the user (`you`); words before the middle of the gap are the signature's and are dropped. The step returns voice spans in stop time. No retry: if the whole stop is refused (its size limit isn't documented), `speakers-part-1..n` sends 5-minute parts, each with the signature in front and its own voice labels.
- **`voices`:** the LLM names each voice other than the user's once (`officer`, `user`, `unattributed`) from up to 600 characters of what it said, with the user's words as context. Then the code places each Whisper word on the voice at its midpoint (or the nearest within 1 s) and starts a new line at each voice change or 1.5 s pause. Only voice numbers come from nova-3; the words come from Whisper.
- **Fallback:** if voices can't be separated, the LLM groups the words into lines and names speakers from the text alone (`conversation-1..n`, one step per batch), as before. If naming fails, lines still split by voice and only the user's voice is named.
- **Llama 3.3 and empty lists:** with a JSON schema, Llama 3.3 answers an empty list (`{"lines":[]}`, `{"items":[]}`). Grouping's schema therefore sets `minItems: 1` (a stop with audio always has a line). The overview does not use JSON mode: `minItems: 1` there makes the model invent issues for a quiet stop, so the prompt shows the answer format and the code parses and checks the reply.
- The client shows the summary in two tabs. **Log:** the conversation as a music player; the line being heard is highlighted, and coaching lines sit between the spoken lines. **Overview:** one time-ordered list; tapping an item plays the Log from that moment.

*v1:* the `EncounterSummary` Workflow; no side effects outside `step.do`.

### Accounts
- **Sign-in:** Firebase Auth with Google, done once during setup. Apple sign-in is left out of v1 because it needs a paid Apple Developer account. The Firebase JS SDK keeps the session on the device and renews the ID token every hour.
- **PWA:** setup asks the user to add Rearview to the Home Screen. On iPhone this keeps Safari from wiping the session and stored data.
- **Edge / API:** verifies the Firebase ID token (a JWT) against Google's public keys with `jose`, checking `iss` (`https://securetoken.google.com/<projectId>`), `aud` (the project ID), `exp` and `sub`. The project ID is a config value, not a secret. The token's user ID owns each stop.
- **User account:** one Durable Object per user ID holds the user's list of stops ("Stops"). Signing in on a new phone brings the stops back.
- **Delete a stop:** from the stop's menu on the Stops screen, after a confirmation. The server deletes the stop first and removes it from the list second, so a failure part way leaves it listed and a retry finishes the job. Then the phone drops any of the stop's audio still in its buffer.
- **Delete account:** from Account, after a confirmation. Firebase only deletes a user who signed in recently, so Google asks the user to sign in again first (inside the tap, so the popup isn't blocked). Then the phone stops resending, clears its buffer, voice signatures and voice settings, and waits for a resend already running, so no upload can create a stop again. Then the server deletes every stop (open ones too, closing their sockets) and the list, and Firebase deletes the user last. If the server step fails, the Firebase user stays, so the user can sign in and retry. Every step is safe to repeat.
- **Sign-in is required.** There are no signed-out stops: Start is only offered to a signed-in user, so every stop belongs to a user ID. Start also needs a voice signature on this phone; after the Sign in tap, a user without one goes to the Voice signature screen first.
- **Start never waits for the network.** The client makes the stop ID itself (a UUID) and records into the local buffer right away; the server calls happen in parallel. v1 assumes the phone has a connection at Start.
- **The WebSocket is authenticated once, when it opens,** so token renewal can't cut off a stop in progress. Browsers can't set headers on a WebSocket, so the client first gets a short-lived, single-use ticket from an authenticated request and passes the ticket when it opens the socket. The ID token never goes in a URL. See [flow.md](flow.md#1-start-a-session).

*v1:* dependencies `firebase` (client, auth module only) and `jose` (Worker).

## AI Gateway

Every Workers AI call (Whisper, Llama, nova-3, embeddings, and the indexing script) goes through the AI Gateway `AI_GATEWAY_ID` (`rearview-gw`), with one helper (`gatewayRun`).
- **Billing and cap:** the Workers plan stays Free. AI calls use the free 10,000 Neurons/day first, then the gateway's prepaid credits (Unified billing). The gateway's spending policy caps what the credits pay. A call refused by the spending cap counts as "AI limit reached": the stop gets the static safe line, and the voice signature check answers 429 ("Try again later"). The docs also don't say how the binding words that error, or whether policies apply to binding calls, so this needs a real test with a tiny cap.
- **Missing gateway ID:** an empty `AI_GATEWAY_ID` fails each AI call with a clear logged error, not at startup, so audio is still stored.
- **No logs:** each call sets `collectLog: false`, so the gateway never stores what was said during a stop.
- **No cache:** caching stays off (the gateway default). It covers only text and image responses, and coaching turns never repeat.

## Limits and cost

The Workers plan stays Free (Paid is $5/month). AI use past the free daily Neurons is paid from the AI Gateway's prepaid credits, up to its spending cap.

- **Workers AI: 10,000 free Neurons/day.** Past that, calls are paid from the gateway's credits (see AI Gateway above), so keep prompts tight.
  - STT (Whisper turbo): $0.000513/audio min ≈ 47 Neurons/min, so about 200 min of transcription a day before any LLM calls.
  - Voice separation (nova-3 batch, summary only): $0.0052/audio min ≈ 470 Neurons/min, once per summary revision. A 10-minute stop uses about half of the free daily Neurons.
  - LLM: once per turn; prompts kept small (corpus sections only when needed). Per-token cost not yet verified.
- **Workers:** 100k requests/day, 10 ms CPU per request. Static assets are free.
- **Durable Objects:** the Free plan supports only SQLite-backed DOs (`new_sqlite_classes`). Free with limits; hitting a limit causes errors, not charges.
- **Workflows:** free; instance state is kept for about 3 days.
- **R2:** free tier for storage and operations; check the limits before demo load.

## Known limits

- **Corpus:** 30 short hand-written sections (federal, New York State, NYC), each checked against its source on one date ([SOURCES.md](../content/us-ny-nyc/SOURCES.md)). Laws change; it is not kept up to date on its own.
- **Recording legality** is out of scope: recording is always on.
- **Voice round-trip latency** has not been measured yet.
- **Voice separation was tested with synthetic voices only.** With a signature in front, every driver turn matched the signature, and a different voice never matched it. Real voices in a car (road noise, the officer outside the window) will be harder, and a speaker change can still land a few words early or late.
- **A signature recorded at home may not match the same voice in the car.** Then the user's lines come from another voice number, and the LLM names that voice from what it said.
- **nova-3's largest accepted file isn't documented.** A long stop that is refused is sent in 5-minute parts; the logs will show the real limit.
- **The voice signature is personal data.** It stays on the phone, is copied to each stop only for its summary, and is deleted with the stop or the account.
- **English only.** Whisper runs with `language: "en"`.
- **Some state lives only in memory.** The current turn and the transcription overlap are kept in Durable Object memory. If the object restarts mid-stop, coaching context is lost, and a window whose transcription never ran shows as "audio not transcribed" (its audio is still stored).
- **No coaching voice in the web app.** WebKit mutes the mic shortly after the page starts speaking, so the web app shows lines on screen instead. A native app can speak and record at once; the backend would not change.
- **Mobile browsers may suspend the mic** when the phone locks, the tab goes to the background, or another app takes the audio. The web app does not yet notice a muted mic or reopen it.
- **Tested on one iPhone only** (iPhone 13 mini, Chrome), not in a real stop.
- **Sharing a stop** is shown in the stop menu but not built yet.

## Later, not v1

- **Live speaker separation:** the voice signature is used only by the summary. Live coaching still labels speakers from text. Per-window diarization doesn't work: in a test, 12 s of two voices came back as one voice.
- **Streaming STT:** `@cf/deepgram/nova-3` and `@cf/deepgram/flux` support real-time over WebSocket. nova-3 costs ~836 Neurons per audio minute (≈12 min/day on Free), so it likely needs the paid plan. How to open the WebSocket from a Worker/DO isn't documented.
- **Voice start:** start a session with the wake phrase. Details to be decided.
