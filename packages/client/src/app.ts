import type { User } from "firebase/auth";
import { type Api, createApi } from "./api/api";
import type { AuthService } from "./api/auth";
import { clearSpeechSettings } from "./audio/speech";
import { clearCovertMode, isCovertMode } from "./recording/covert-mode";
import { LineFeed } from "./recording/line-feed";
import { RecordingSession } from "./recording/session";
import { parseRoute, routes } from "./router";
import { accountScreen } from "./screens/account";
import { coachScreen } from "./screens/coach";
import { homeScreen } from "./screens/home";
import { recordingScreen } from "./screens/recording";
import { settingsScreen } from "./screens/settings";
import { signatureScreen } from "./screens/signature";
import { messageScreen, signInScreen } from "./screens/signin";
import { stopsScreen } from "./screens/stops/stops-screen";
import { summaryScreen } from "./screens/summary/summary-screen";
import { voiceScreen } from "./screens/voice";
import type {
  SignatureStore,
  VoiceSignature,
} from "./signature/signature-store";
import { resendIdle, resendPending } from "./sync/resend";
import type { LocalBuffer } from "./sync/store";
import type { Screen } from "./ui/dom";
import { showToast } from "./ui/toast";

const STORAGE_ERROR =
  "This browser can't store audio on the phone, so Rearview can't record safely here. Try another browser, or leave private browsing.";

/** Holds the app state and picks the screen. No framework: each render rebuilds one screen. */
export class App {
  private readonly api: Api;
  private user: User | null = null;
  private authKnown = false;
  private session: RecordingSession | null = null;
  /** Lines for the coaching screen; null in covert mode (lines go to toasts). */
  private feed: LineFeed | null = null;
  private finishing: Promise<void> | null = null;
  private screen: Screen | null = null;
  /** Set during account deletion: no resend may recreate a stop on the server meanwhile. */
  private deletingAccount = false;
  /** This phone's voice signature for the signed-in user; Start needs it. */
  private signature: VoiceSignature | null = null;
  /** False while the signature is being read for the current user. */
  private signatureKnown = false;
  /** Set by the Sign in tap: a user without a signature goes to record one first. */
  private onboarding = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly auth: AuthService,
    private readonly buffer: LocalBuffer | null,
    private readonly signatures: SignatureStore | null,
  ) {
    this.api = createApi(auth.getToken);
    window.addEventListener("hashchange", () => this.render());
    window.addEventListener("online", () => this.resend());
    auth.onChange((user) => {
      this.user = user;
      this.authKnown = true;
      this.signature = null;
      this.signatureKnown = false;
      if (user) this.loadSignature(user.uid);
      this.render();
      this.resend();
    });
    this.render();
  }

  private render(): void {
    this.screen?.dispose?.();
    this.screen = this.pickScreen();
    this.root.replaceChildren(this.screen.el);
    window.scrollTo(0, 0);
  }

  private pickScreen(): Screen {
    if (!this.authKnown) return messageScreen("Rearview", "Loading…");
    const user = this.user;
    if (!user) return signInScreen(() => this.signIn());
    if (!this.signatureKnown) return messageScreen("Rearview", "Loading…");
    // While recording, every route shows the player (covert mode) or the coaching screen.
    const session = this.session;
    if (session) {
      const props = {
        startedAt: session.startedAt,
        onStop: () => this.stop(session),
      };
      return this.feed
        ? coachScreen({ ...props, feed: this.feed })
        : recordingScreen(props);
    }
    const route = parseRoute(location.hash);
    switch (route.name) {
      case "home":
        return homeScreen({
          onStart: () => this.start(user),
          storageError: this.buffer ? null : STORAGE_ERROR,
          signatureMissing: this.signature === null,
        });
      case "stops":
        return stopsScreen({
          api: this.api,
          buffer: this.buffer,
          ownerUid: user.uid,
          finishing: this.finishing,
        });
      case "summary":
        return summaryScreen(this.api, route.encounterId);
      case "account":
        return accountScreen({
          user,
          onSignOut: () => this.auth.signOut(),
          onDeleteAccount: () => this.deleteAccount(),
        });
      case "settings":
        return settingsScreen({ signature: this.signature });
      case "voice":
        return voiceScreen();
      case "signature":
        return signatureScreen({
          mode: route.mode,
          existing: this.signature,
          check: (wav) => this.api.checkSignature(wav),
          save: (wav) => this.saveSignature(user.uid, wav),
        });
    }
  }

  private async signIn(): Promise<void> {
    this.onboarding = true;
    try {
      await this.auth.signIn();
    } catch (error) {
      this.onboarding = false;
      throw error;
    }
  }

  /** Reads the user's signature from this phone, then renders (or starts setup after sign-in). */
  private loadSignature(uid: string): void {
    const read = this.signatures
      ? this.signatures.load(uid)
      : Promise.resolve(null);
    read
      .catch((error: unknown) => {
        // Treated as "not recorded": the user records it again; Start stays locked meanwhile.
        console.error("Reading the voice signature failed", error);
        return null;
      })
      .then((signature) => {
        if (this.user?.uid !== uid) return;
        this.signature = signature;
        this.signatureKnown = true;
        const setup = this.onboarding && signature === null;
        this.onboarding = false;
        if (setup) this.navigate(routes.signature);
        else this.render();
      })
      .catch((error: unknown) => {
        console.error(
          "Showing the app after reading the signature failed",
          error,
        );
      });
  }

  /** Keeps an accepted recording on this phone, replacing the old one. */
  private async saveSignature(
    uid: string,
    wav: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    if (!this.signatures) {
      throw new Error("this browser can't store data on the phone");
    }
    const signature: VoiceSignature = {
      uid,
      wav: wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength),
      recordedAt: Date.now(),
    };
    await this.signatures.save(signature);
    if (this.user?.uid === uid) this.signature = signature;
  }

  /** Runs inside the Start tap (see RecordingSession.start). */
  private async start(user: User): Promise<string | null> {
    if (!this.buffer) return STORAGE_ERROR;
    if (!this.signature) return "Record your voice signature to start.";
    // Read once per stop: Settings can't be opened while recording.
    const feed = isCovertMode(localStorage) ? null : new LineFeed();
    const result = await RecordingSession.start({
      api: this.api,
      buffer: this.buffer,
      ownerUid: user.uid,
      signature: new Uint8Array(this.signature.wav),
      showLine: feed ? (line) => feed.publish(line) : showToast,
    });
    if (!result.ok) return result.message;
    this.feed = feed;
    this.session = result.session;
    this.render();
    return null;
  }

  private stop(session: RecordingSession): void {
    this.session = null;
    this.feed = null;
    const finishing = session.stop();
    this.finishing = finishing;
    finishing
      .catch((error: unknown) => {
        console.error("Stop did not finish cleanly", error);
      })
      .finally(() => {
        if (this.finishing === finishing) this.finishing = null;
        this.resend();
      });
    this.navigate(routes.stops);
  }

  /**
   * Google first (it must open inside the tap). Then this phone: resends stop and its buffer is
   * cleared, so no upload can recreate a stop after the server step. Then the server data, and
   * the Firebase user last. If the server fails, the Firebase user stays, so a retry works.
   */
  private async deleteAccount(): Promise<void> {
    await this.step("Google didn't confirm it's you. Try again.", () =>
      this.auth.confirmIdentity(),
    );
    this.deletingAccount = true;
    try {
      await this.step("Couldn't clear this phone. Try again.", async () => {
        await this.buffer?.clear();
        await this.signatures?.clear();
        this.signature = null;
        clearSpeechSettings();
        clearCovertMode(localStorage);
        // A run that started before the flag may still be posting; let it finish first.
        await resendIdle();
      });
      await this.step("Couldn't delete your stops. Try again.", () =>
        this.api.deleteAccount(),
      );
      await this.step(
        "Your stops are deleted, but the account isn't. Try again.",
        () => this.auth.deleteUser(),
      );
    } finally {
      this.deletingAccount = false;
    }
    // The auth listener shows sign-in; start from Home next time.
    history.replaceState(null, "", location.pathname);
  }

  /** Runs one step of a flow; on failure logs the cause and rejects with `message` for the UI. */
  private async step(message: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      console.error(message, error);
      throw new Error(message);
    }
  }

  private navigate(hash: string): void {
    if (location.hash === hash) this.render();
    else location.hash = hash;
  }

  /** Uploads audio left on the device by earlier stops. */
  private resend(): void {
    const user = this.user;
    if (!user || !this.buffer || this.finishing || this.deletingAccount) return;
    resendPending({
      api: this.api,
      buffer: this.buffer,
      ownerUid: user.uid,
      activeEncounterId: this.session?.encounterId ?? null,
    }).catch((error: unknown) => {
      console.error("Resending buffered audio failed", error);
    });
  }
}
