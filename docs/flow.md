# Data flow

The calls between components, in order, one diagram per scenario. Components are described in [architecture.md](architecture.md). Endpoint paths and message names are proposals until the code exists.

## 1. Start a session

```mermaid
sequenceDiagram
    participant C as Browser client
    participant W as Worker
    participant D as EncounterSession DO
    participant U as UserAccount DO

    Note over C: Start tapped
    C->>C: encounterId = new UUID
    C->>C: start AudioWorklet into local buffer, Wake Lock, shows "Stay calm, keep your hands visible. Rearview is listening."
    C->>W: POST /api/encounters/{id} (Authorization: Bearer Firebase ID token)
    W->>W: verify ID token with jose (iss, aud, exp, sub); owner = user ID
    alt token invalid or expired
        W-->>C: 401
        C->>C: refresh the ID token with Firebase and retry (still recording locally)
    else valid
        W->>D: create(encounterId, owner, started_at) → single-use ticket (~30 s)
        W->>U: add stop (encounterId)
        W-->>C: 201 { ticket }
    end
    C->>W: GET /api/encounters/{id}/ws?ticket=… (WebSocket upgrade)
    W->>D: forward upgrade
    D->>D: check ticket, burn it
    D-->>C: WebSocket open
    C->>D: send buffered windows (flow 2)
    C->>W: PUT /api/encounters/{id}/signature (this phone's voice signature)
    W->>D: saveSignature(owner, wav)
    D->>D: store encounters/{id}/signature.wav in R2
    W-->>C: 204 (a failure is retried on the next connection)
```

Start is only shown to a signed-in user with a voice signature on this phone. Recording starts before any network call, so Start never waits for the server. The ticket is the only credential in the URL: it is short-lived, single-use and tied to one encounter, so it is harmless in logs. The ID token itself never goes in a URL. v1 assumes the phone has a connection at Start.

## 2. One audio window

```mermaid
sequenceDiagram
    participant C as Browser client
    participant D as EncounterSession DO
    participant R as R2
    participant S as Whisper (Workers AI)

    C->>C: collect PCM, soft cut at quietest point (4–6 s), wrap as WAV
    C->>C: save window to local buffer (IndexedDB)
    C->>D: ws: audio { seq, t_start, t_end, wav }
    Note over D: seq already stored (a resend)? ack again and stop here.
    D->>D: sha256(wav)
    D->>R: put encounters/{id}/{seq}.wav
    D->>D: insert log row (seq, t_start, t_end, r2_key, sha256, text=null, speaker=unattributed)
    D-->>C: ws: ack { seq }
    C->>C: delete window from local buffer
    Note over D,S: Prepend ~0.5 s tail of window seq-1 (overlap only for STT, never stored).<br/>initial_prompt = last sentence of previous window. vad_filter off.
    D->>S: run(audio, initial_prompt)
    S-->>D: segments[].words[] { word, start, end }
    Note over D: Merge: absolute = t_start − overlap + word.start.<br/>Keep words whose midpoint is in [t_start, t_end).
    D->>D: update log row (overlap_ms, text)
```

If Whisper fails, the row keeps `text = null`: the audio and its hash are still archived, and the DO sends `degraded { reason: stt_failed }` (see section 4).

## 3. End of a speaking turn

```mermaid
sequenceDiagram
    participant C as Browser client
    participant D as EncounterSession DO
    participant K as Corpus index (Vectorize)
    participant L as LLM (Workers AI)

    Note over D: Turn ends: ~1 s pause after speech (from word timestamps).<br/>Windows with no speech skip this.
    D->>L: embed the turn (bge-base-en-v1.5)
    L-->>D: vector
    D->>K: Vectorize query (top 4, this jurisdiction)
    K-->>D: closest section IDs
    D->>D: map IDs to bundled sections, add missed keyword matches (max 4)
    Note over D,K: Embedding or Vectorize fails or is slower than CORPUS_LOOKUP_TIMEOUT_MS (3 s): keyword lookup alone, logged.
    D->>L: system prompt + recent turns + new turn (+ sections)
    L-->>D: { speakers per line, coaching: text + citation | none }
    D->>D: update speaker labels (user / officer / unattributed)
    alt coaching line
        D->>D: keep the line (time, text, citation) for the summary
        D-->>C: ws: coach { text, citation }
        C->>C: show line (toast, or big line with Covert mode off) + log, reset heartbeat timer
    else nothing
        Note over C,D: no message, user hears nothing
    end
```

## 4. Heartbeat and failure alerts

```mermaid
sequenceDiagram
    participant C as Browser client
    participant D as EncounterSession DO

    loop while the session is open
        alt ~30 s without coaching and acks arriving
            C->>C: soft tone or "still listening"
        else no ack for recent windows, or WebSocket closed
            C->>C: "I've lost connection. Stay calm, keep your hands visible."
        else mic stopped (track ended / page suspended)
            C->>C: "I can't hear anymore. Stay calm, keep your hands visible."
        end
    end
    D-->>C: ws: degraded { reason: quota | llm_timeout | stt_failed }
    C->>C: show the static safe line, once per kind of failure per stop
```

The DO keeps logging audio to R2 even when STT or the LLM fails, so the archive stays complete.

## 5. End of encounter

```mermaid
sequenceDiagram
    participant C as Browser client
    participant D as EncounterSession DO
    participant F as EncounterSummary Workflow
    participant L as LLM (Workers AI)
    participant N as nova-3 (Workers AI)
    participant R as R2

    C->>C: player's Pause button → "Stop playback?" → Stop
    C->>C: stop AudioWorklet, flush local buffer, release Wake Lock
    C->>D: ws: end
    D->>F: create(id: {encounterId}-r1)
    F->>D: step "load-log": get log
    D-->>F: windows, words with times, coaching lines
    F->>R: step "speakers": read the signature and each window
    F->>N: one WAV: signature + 1 s silence + windows in time order (diarize)
    N-->>F: a voice number per word
    alt voices found
        F->>F: the signature's voice = user; drop the signature's words; voice spans in stop time
        F->>L: step "voices": what each other voice said
        L-->>F: officer / user / unattributed per voice
        F->>F: lines = Whisper's words, split where the voice changes or after a 1.5 s pause
    else whole stop refused, then 5-minute parts refused too
        F->>F: cut words into short pieces (pauses, sentence ends)
        loop each batch of 80 pieces
            F->>L: step "conversation-n": numbered pieces
            L-->>F: lines: last piece + speaker each
        end
        F->>F: build lines from the words (text never from the LLM)
    end
    F->>L: step "overview": numbered lines
    L-->>F: items: kind (question / answer / issue) + line number + text
    F->>D: step "persist": save summary (an older revision never replaces a newer one)
    C->>D: GET /api/encounters/{id}/summary
    D-->>C: summary
```

Each step is named and idempotent: a retry never writes the summary twice. The DO closes the encounter itself when `end` arrives.

Windows are only how audio travels: a sentence can cross a window edge, or be shorter than one window. So the summary builds real lines from the stored words. First it separates voices from the audio ("speakers"): one voice number per person for the whole stop, with the user found by the voice signature. A missing window becomes silence, so file times map to stop times. If the whole stop is refused, "speakers-part-n" sends 5-minute parts, each with the signature. Without voices, it groups the words with the LLM alone: The LLM only decides where each line ends and who spoke; the code builds each line's text from the words, so nothing said can be changed or invented. The code checks that the lines cover every piece once, in order. If a "conversation" step still fails after its retries, that batch is split at 1 s pauses with every line `unattributed`. A window that was never transcribed becomes one "[audio not transcribed]" line.

Each overview item names a line by number, and the code takes its time from that line, so every item leads to a real moment in the audio. Items with an unknown kind or line are dropped. If the "overview" step still fails after its retries, the summary is saved with the full conversation and `written: false`.

## 6. Connection lost, or the client is gone

```mermaid
sequenceDiagram
    participant C as Browser client
    participant D as EncounterSession DO
    participant F as EncounterSummary Workflow

    alt WebSocket drops, client still alive
        C->>C: keep capturing into the local buffer
        C->>D: get a new single-use ticket, reconnect WebSocket (flow 1)
        C->>D: resend unacked windows in seq order
        D-->>C: ack each (duplicates acked, not stored twice), reset alarm to now + 2 min
    else client gone (phone dead, tab killed)
        C--)D: best-effort flush on pagehide
        Note over D: alarm fires: no window for 2 min (config value)
        D->>D: mark encounter interrupted
        D->>F: create(id: {encounterId}-r{n}), summary notes it is partial
    end

    opt client comes back after the timeout
        C->>D: get a ticket, reconnect, resend unacked windows
        D->>D: store them (status stays interrupted)
        D-->>C: ack each
        D->>F: create(id: {encounterId}-r{n+1}), summary re-run with the late audio
    end
```

A WebSocket that closes without a Stop doesn't close the encounter; only the alarm or a confirmed Stop does. Each summary run gets its own Workflow instance ID, `{encounterId}-r{revision}`. Per the Workflows docs, `create()` throws `instance.already_exists` when the ID belongs to an instance still within retention (3 days on Free), whether it finished or not; IDs can be up to 100 characters. The revision is stored in the DO before `create()`, so a retried `create()` for the same revision hits `instance.already_exists`, which the DO treats as "already started". The persist step keeps only the newest revision. Audio captured while offline that never reached the DO is lost only if the phone dies before it reconnects.

## 7. Play back audio from a line

```mermaid
sequenceDiagram
    participant C as Browser client
    participant W as Worker
    participant R as R2

    C->>W: GET /api/encounters/{id}/audio/{seq}
    W->>W: verify ID token; its user ID must own the encounter, else 404
    W->>R: get encounters/{id}/{seq}.wav
    R-->>W: wav
    W-->>C: audio/wav (bucket is never public)
```

The summary lists every stored window with its time range. To play from a line, the client finds the window that holds the line's start and starts there, partway into it. It schedules the next windows back to back, so the stop plays without gaps.

## 8. Delete a stop

```mermaid
sequenceDiagram
    participant C as Browser client
    participant W as Worker
    participant S as EncounterSession DO
    participant R as R2
    participant U as UserAccount DO

    C->>C: stop menu → Delete stop → confirm
    C->>W: DELETE /api/encounters/{id}
    W->>W: verify ID token
    W->>S: deleteStop(uid)
    alt not the owner, or no such stop
        S-->>W: not_found
        W-->>C: 404
    else still open
        S-->>W: open
        W-->>C: 409 (the client says it is still recording)
    else
        S->>S: refuse new windows, wait for uploads in progress
        S->>R: list encounters/{id}/ page by page, delete each page
        S->>S: delete alarm, delete all storage, keep a "deleted" marker
        S-->>W: ok
        W->>U: removeStop(id)
        W-->>C: 204
        C->>C: drop the stop's windows from the local buffer, reload Stops
    end
```

A repeat of the call answers 204 again. A late summary run or resent audio finds the marker and changes nothing. A phone that still holds the stop's audio gets 404 when it resends, and drops that audio.

## 9. Delete the account

```mermaid
sequenceDiagram
    participant C as Browser client
    participant G as Google (Firebase Auth)
    participant W as Worker
    participant U as UserAccount DO
    participant S as EncounterSession DO (each stop)

    C->>C: Account → Delete account and all stops → confirm
    C->>G: sign in again (popup)
    G-->>C: ok
    C->>C: stop resends, clear the local buffer and voice settings
    C->>W: DELETE /api/account
    W->>U: allStopIds()
    loop each stop
        W->>S: deleteStop(uid, force) (closes its socket if open)
        W->>U: removeStop(id)
    end
    W-->>C: 204
    C->>C: (nothing left on the phone)
    C->>G: delete the Firebase user
    G-->>C: signed out → sign-in screen
```

Each stop leaves the list only after it is deleted, so a failure part way can be retried. If the server step fails, the Firebase user is kept for the retry.
