# User story

How a stop looks from the user's side. Technical detail lives in [architecture.md](architecture.md) and [flow.md](flow.md).

## Setup (once)

- The user signs in with Google and adds Rearview to the Home Screen.
- The Home screen has one large **Start** button, a menu (Stops, Account) and a status line: "Mic ready · New York City · Traffic stops".
- In **Account** they can see their Google account, the jurisdiction and Home Screen status, open **Coaching voice** to pick the voice and speed Rearview speaks with (and play a sample in the earbud), sign out, or delete the account and all stops (after a confirmation, and Google asks them to sign in once more).

## Before the stop

1. The user is pulled over. While the officer walks to the window, they open Rearview, put in one earbud, and **tap Start**.
   - **Earbud reminder.** Coaching must be heard only by the user: through the phone speaker or the car audio, the officer could hear Rearview. The Start screen always shows a tooltip:
     > Use one earbud so only you hear Rearview. Not the phone speaker or the car audio.

     There is no device detection, so it works the same in every browser, iPhone included, and it never blocks Start.
2. Rearview starts recording, and the first thing the user hears in the earbud is a calming instruction: *"Stay calm and relaxed. Rearview is listening."* From here on the phone can sit face down. If the officer glances at the screen, it looks like a music player.

## During the stop

- **The user talks only to the officer.** They never tap, look at the screen, or speak to Rearview: talking to the phone would annoy the officer and can make the stop worse.
- **Rearview listens to everything** (officer and user) and keeps a timestamped transcript backed by the original audio.
- **Rearview speaks only into the earbud, only to the user.** After each speaking turn it decides whether a coaching line helps. If it does, the user hears 1–2 calm sentences: what they can say, or a de-escalation reminder, based on the jurisdiction's rights. Otherwise it stays silent.
- **The user is never left wondering whether it works:**
  - **Heartbeat:** after ~30 s without coaching, a soft tone or a quiet "still listening".
  - **Failure alert:** if the connection drops, the mic stops, or the AI quota runs out, the user hears it once, with a safe line, e.g. "I've lost connection. Stay calm, keep your hands visible."
  - So silence means it's working, and a problem is always announced.
- **Safety first, always:** stay calm, keep hands visible, don't physically resist even if a search seems unlawful; challenge it later through a lawyer.

## After the stop

1. The user taps the player's **Pause** button, the only control that works. It asks *"Stop playback?"* with *Keep playing* / *Stop*; **Stop** ends the encounter and opens Stops. There is no real pause. If the phone dies or the app is killed mid-stop, Rearview closes the encounter on its own and keeps everything that reached the server.
2. Rearview produces a summary for a lawyer, in two tabs:
   - **Log:** the conversation, line by line, with who spoke and when, and Rearview's own coaching lines in place. It plays like a music player, and the line being heard is highlighted.
   - **Overview:** what was asked, what was answered, and possible issues, in time order. Tapping one plays the Log from that moment.
3. Lines where Rearview couldn't tell who spoke are marked `unattributed`, never guessed.
4. Later, the user opens **Stops** from the menu to see all their past stops ("Summary ready" or "Interrupted") and go through each summary. Each stop has a menu (⋮) with **Delete stop**, which asks first and then deletes its audio, log and overview for good. **Share** is in the same menu but not built yet.

## Out of scope for v1

- **Recording legality.** Recording is always on (interview demo); the README notes it in one line.
- **Starting by voice** (saying the wake phrase instead of tapping Start). Details to be decided.
- **Voice signature** for reliable speaker recognition. See [architecture.md](architecture.md#later-not-v1).
