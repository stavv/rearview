# User story

How a stop looks from the user's side. Technical detail lives in [architecture.md](architecture.md) and [flow.md](flow.md).

## Setup (once)

- The user signs in with Google and adds Rearview to the Home Screen.
- Right after sign-in, they record their **voice signature**: they read 5 short fixed lines out loud, one at a time (about 15–25 s). They see all 5 first; while recording, only the current line shows, large, and they tap **Next** after each (**Done** on the last ends the recording, **Back** undoes a mis-tap). Rearview checks it heard the whole phrase, then keeps it on this phone. It helps the summary tell their voice from the officer's. Until this phone has one, Start is locked, with a link to record it (on a new phone too).
- The Home screen has one large **Start** button, a menu (Stops, Settings, Account) and a status line: "Mic ready · New York City · Traffic stops".
- In **Settings** they turn **Covert mode** on or off (on: the stop looks like a music player and lines show as short notes; off: the latest line shows in big text), see that **Coaching on screen** is on (it can't be turned off in the web app), listen to or re-record their voice signature, and see the Home Screen status and the jurisdiction.
- In **Account** they see their Google account, sign out, or delete the account and all stops (after a confirmation, and Google asks them to sign in once more).

## Before the stop

1. The user is pulled over. While the officer walks to the window, they open Rearview, put the phone where they can see it, and **tap Start**.
   - **Where to put the phone.** The web app never speaks during a stop, so the user has to see the screen. The Start screen shows a tip that follows Covert mode:
     > Put the phone where you can glance at it. Coaching shows as short notes. (Covert mode on)

     > Put the phone in a mount you can see. Coaching shows in big text. (Covert mode off)

     It never blocks Start. A native app would speak into one earbud instead.
2. Rearview starts recording, and the first thing the user gets is a calming instruction: *"Stay calm, keep your hands visible. Rearview is listening."* (In the earbud in a native app. The web app shows it on screen, because on iPhone speech mutes the mic.) From here on the phone stays where the user can glance at it; face down, the web app gives no coaching. If the officer glances at the screen, it looks like a music player (with Covert mode on; with it off, the screen shows the latest line in big text).

## During the stop

- **The user talks only to the officer.** They never tap or speak to Rearview, and at most glance at the screen: talking to the phone would annoy the officer and can make the stop worse.
- **Rearview listens to everything** (officer and user) and keeps a timestamped transcript backed by the original audio.
- **Rearview speaks only into the earbud, only to the user.** After each speaking turn it decides whether a coaching line helps. If it does, the user hears 1–2 calm sentences on what they can say or do, based on the jurisdiction's rights. If no rule fits, it stays silent rather than repeat "stay calm".
- **The user is never left wondering whether it works:**
  - **Heartbeat:** after ~30 s without coaching, a soft tone or a quiet "still listening".
  - **Failure alert:** if the connection drops, the mic stops, or the AI quota runs out, the user hears it once, with a safe line, e.g. "I've lost connection. Stay calm, keep your hands visible."
  - So silence means it's working, and a problem is always announced.
- **Safety, briefly:** a coaching line never tells the user to resist or argue; an unlawful search is challenged later through a lawyer. The "stay calm, keep your hands visible" reminder comes only with the start line and failure alerts, so coaching lines stay short.

## After the stop

1. The user taps the player's **Pause** button, the only control that works. It asks *"Stop playback?"* with *Keep playing* / *Stop*; **Stop** ends the encounter and opens Stops. There is no real pause. If the phone dies or the app is killed mid-stop, Rearview closes the encounter on its own and keeps everything that reached the server.
2. Rearview produces a summary for a lawyer, in two tabs:
   - **Log:** the conversation, line by line, with who spoke and when, and Rearview's own coaching lines in place. It plays like a music player, and the line being heard is highlighted.
   - **Overview:** what was asked, what was answered, and possible issues, in time order. Tapping one plays the Log from that moment.
3. The summary marks lines in the user's voice as theirs, by matching the voice signature. Lines where Rearview couldn't tell who spoke are marked `unattributed`, never guessed.
4. Later, the user opens **Stops** from the menu to see all their past stops ("Summary ready" or "Interrupted") and go through each summary. Each stop has a menu (⋮) with **Delete stop**, which asks first and then deletes its audio, log and overview for good. **Share** is in the same menu but not built yet.

## Out of scope for v1

- **Recording legality.** Recording is always on (interview demo); the README notes it in one line.
- **Starting by voice** (saying the wake phrase instead of tapping Start). Details to be decided.
