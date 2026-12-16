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
| LLM | Workers AI: Llama 3.3 (8B in dev) |
| Blob storage | R2 (private bucket) |
| Corpus | Files in `content/{jurisdiction}`, plain keyword/tag lookup |
| Identity | Firebase Auth (Google sign-in); ID token verified in the Worker with `jose` |
| User account ("Stops") | Durable Object per user ID |

**Where the code abstracts the provider, and where it doesn't.** Speech-to-text, the LLM and blob storage sit behind small adapters (model IDs are config values), so they can be swapped. The session does not: the Durable Object gives one writer per encounter, the live connection and the database in the same place, and abstracting that would mean rebuilding it badly. On another provider it becomes a sticky session plus a per-session lock and a database.

## Components

### Client
- **Screens:** sign-in (Google), Home (Start button, earbud tooltip, status line "Mic ready · New York City · Traffic stops"), a menu with Stops and Account, Stops (past stops: "Summary ready" / "Interrupted"), Account (Google account, jurisdiction, coaching voice, Home Screen status, sign out, delete account and all stops), Coaching voice, and the recording screen. See [user-story.md](user-story.md).
- **Recording screen looks like a music player,** so the screen doesn't draw the officer's attention. Only its Pause button works, and it is the way to end the stop: it asks "Stop playback?" with *Keep playing* / *Stop*. There is no real pause. There is no text input.
- **Coaching voice:** a screen opened from Account lists the phone's English `speechSynthesis` voices, with a speed setting (slower, normal, faster) and a "Play sample" button. The choice is stored on the device.
- **Local buffer:** each window is saved on the device before it is sent and deleted only when the session acks it. After a reconnect, unacked windows are resent in `seq` order.
- **Audio capture:** collects raw PCM and wraps each window in a WAV header (16 kHz mono), sent over the live connection. Each window is a complete file.
- **Soft cut:** windows aim for 5 s and end at the quietest moment between 4 and 6 s. Windows don't overlap and have no gaps.
- **Output:** speaks coaching lines into the earbud with on-device text-to-speech. The first line after Start is always a calming one ("Stay calm and relaxed. Rearview is listening.").
- **Earbud reminder:** the Start screen always shows "Use one earbud so only you hear Rearview. Not the phone speaker or the car audio." No device detection; it never blocks Start.
- **Heartbeat and failure alerts** are generated on the client, so they still work when the backend stalls.
- **Stops:** lists the user's past encounters and opens each one's summary. The list comes from the user's account (see [Accounts](#accounts)), so it comes back on a new phone.
- **Mic unavailable at Start:** the session doesn't start, and the client says so on screen and in the earbud.
- **Known risk:** mobile browsers (iOS Safari especially) may suspend the mic when the phone locks or the tab is backgrounded.

*v1:* `AudioWorklet` for capture (not `MediaRecorder`: its timeslice chunks aren't independently decodable, only the first carries the WebM header); Web Audio loudness for the soft cut, no VAD library; `speechSynthesis` for output; IndexedDB for the local buffer; a best-effort flush on `pagehide`. Wake Lock API: taken on Start, released on Stop; the browser drops it whenever the page is hidden, so it is taken again on `visibilitychange` while the session is active. No frontend framework.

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

Each coaching line spoken into the earbud is also kept, with its time (the end of the turn it answered), its text and its citation. The summary shows these lines between the spoken lines. They have no audio of their own.

Plus encounter metadata: start/end, status (`open` / `closed` / `interrupted`), officer name/badge/agency, location.

### Speech-to-text
- Batch transcription per window, with word-level timestamps.
- The session sends ~0.5 s of the previous window in front of each window (never stored) and keeps only words whose midpoint falls in the window's own range. See [flow.md](flow.md#2-one-audio-window).
- Transcript parsing lives behind one adapter.

*v1:* `@cf/openai/whisper-large-v3-turbo`. `audio` as base64; output `segments[].words[]` with `start`/`end` in seconds. Keep `vad_filter` off (its timestamps may be relative to the trimmed audio; undocumented). Supported containers and max size aren't documented: confirm WAV with a real call.

### LLM
- Called once per speaking turn: labels speakers from context and returns a 1–2 sentence coaching line with a corpus citation, or nothing.
- Writes the summary in the background job.

*v1:* dev `@cf/meta/llama-3.1-8b-instruct`, to save quota; demo `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Check the exact ID and that it is on the Free plan in the Workers AI model catalog: some models became paid-only in 2026. Per-turn output uses JSON mode (`response_format` with a JSON Schema), listed for both models (not for the 8B `-fast` variant); no streaming with JSON mode. If the call fails with `JSON Mode couldn't be met` or times out, labels stay `unattributed` and that turn gets no coaching line. The server sends `degraded`, and the phone gives the one static safe line ("Coaching is unavailable. Rearview is still recording. Stay calm and keep your hands visible."), once per kind of failure.

### Blob storage: the audio archive
- Non-overlapping windows at `encounters/{id}/{seq}.wav`; concatenated, they are the full stop.
- Written during the stop, so the audio survives a lost phone. Private; read only through the Edge / API.

*v1:* R2.

### Corpus
- Per-jurisdiction content. Adding a jurisdiction means adding content, no code changes.
- **Retrieval: plain keyword/tag lookup.** One jurisdiction and one scenario (traffic stops) make a small corpus, so matching the turn's words against each section's tags is enough. It is free, deterministic and easy to test.
- **For a real production system: Vectorize.** With many jurisdictions and officers phrasing things in ways no tag list anticipates, semantic search would find sections that keywords miss. Retrieval sits behind one function, so the swap doesn't touch the session code.

*v1:* files in `content/us-ny-nyc` (New York City). Each section is tagged with its level (`federal`, `state`, `city`) and its source, so a coaching line can cite exactly which rule it used.

### Background job: the summary
- Named, idempotent steps: load the log → LLM groups the words into conversation lines and names speakers (one step per batch) → LLM writes the overview (questions, answers, possible issues, each pointing at a line) → persist. A retry never writes the summary twice. See [flow.md](flow.md#5-end-of-encounter).
- The client shows the summary in two tabs. **Log:** the conversation as a music player; the line being heard is highlighted, and coaching lines sit between the spoken lines. **Overview:** one time-ordered list; tapping an item plays the Log from that moment.

*v1:* the `EncounterSummary` Workflow; no side effects outside `step.do`.

### Accounts
- **Sign-in:** Firebase Auth with Google, done once during setup. Apple sign-in is left out of v1 because it needs a paid Apple Developer account. The Firebase JS SDK keeps the session on the device and renews the ID token every hour.
- **PWA:** setup asks the user to add Rearview to the Home Screen. On iPhone this keeps Safari from wiping the session and stored data.
- **Edge / API:** verifies the Firebase ID token (a JWT) against Google's public keys with `jose`, checking `iss` (`https://securetoken.google.com/<projectId>`), `aud` (the project ID), `exp` and `sub`. The project ID is a config value, not a secret. The token's user ID owns each stop.
- **User account:** one Durable Object per user ID holds the user's list of stops ("Stops"). Signing in on a new phone brings the stops back.
- **Delete a stop:** from the stop's menu on the Stops screen, after a confirmation. The server deletes the stop first and removes it from the list second, so a failure part way leaves it listed and a retry finishes the job. Then the phone drops any of the stop's audio still in its buffer.
- **Delete account:** from Account, after a confirmation. Firebase only deletes a user who signed in recently, so Google asks the user to sign in again first (inside the tap, so the popup isn't blocked). Then the phone stops resending, clears its buffer and voice settings, and waits for a resend already running, so no upload can create a stop again. Then the server deletes every stop (open ones too, closing their sockets) and the list, and Firebase deletes the user last. If the server step fails, the Firebase user stays, so the user can sign in and retry. Every step is safe to repeat.
- **Sign-in is required.** There are no signed-out stops: Start is only offered to a signed-in user, so every stop belongs to a user ID.
- **Start never waits for the network.** The client makes the stop ID itself (a UUID) and records into the local buffer right away; the server calls happen in parallel. v1 assumes the phone has a connection at Start.
- **The WebSocket is authenticated once, when it opens,** so token renewal can't cut off a stop in progress. Browsers can't set headers on a WebSocket, so the client first gets a short-lived, single-use ticket from an authenticated request and passes the ticket when it opens the socket. The ID token never goes in a URL. See [flow.md](flow.md#1-start-a-session).

*v1:* dependencies `firebase` (client, auth module only) and `jose` (Worker).

## Free plan limits and cost

v1 stays on the Workers Free plan unless its limits get in the way (Paid is $5/month).

- **Workers AI: 10,000 Neurons/day.** This is the limit that bites. On Free it is a hard cap with no overage.
  - STT (Whisper turbo): $0.000513/audio min ≈ 47 Neurons/min, so about 200 min of transcription a day before any LLM calls.
  - LLM: once per turn; prompts kept small (corpus sections only when needed). Per-token cost not yet verified.
- **Workers:** 100k requests/day, 10 ms CPU per request. Static assets are free.
- **Durable Objects:** the Free plan supports only SQLite-backed DOs (`new_sqlite_classes`). Free with limits; hitting a limit causes errors, not charges.
- **Workflows:** free; instance state is kept for about 3 days.
- **R2:** free tier for storage and operations; check the limits before demo load.

## Later, not v1

- **Voice signature:** at setup, record a ~5 s user sample, prepend it to each window and transcribe with a diarizing model (`@cf/deepgram/nova-3` with `diarize: true`); whichever speaker number the sample gets is the user. Workers AI has no speaker-embedding or voice-ID model. Unverified: Free-plan availability, Neuron cost for this use, the speaker output field name, whether `diarize` works over WebSocket.
- **Streaming STT:** `@cf/deepgram/nova-3` and `@cf/deepgram/flux` support real-time over WebSocket. nova-3 costs ~836 Neurons per audio minute (≈12 min/day on Free), so it likely needs the paid plan. How to open the WebSocket from a Worker/DO isn't documented.
- **Voice start:** start a session with the wake phrase. Details to be decided.
