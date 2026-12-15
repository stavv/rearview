import type { User } from "firebase/auth";
import { type Api, createApi } from "./api/api";
import type { AuthService } from "./api/auth";
import { clearSpeechSettings } from "./audio/speech";
import { RecordingSession } from "./recording/session";
import { parseRoute, routes } from "./router";
import { accountScreen } from "./screens/account";
import { homeScreen } from "./screens/home";
import { recordingScreen } from "./screens/recording";
import { messageScreen, signInScreen } from "./screens/signin";
import { stopsScreen } from "./screens/stops/stops-screen";
import { summaryScreen } from "./screens/summary/summary-screen";
import { voiceScreen } from "./screens/voice";
import { resendIdle, resendPending } from "./sync/resend";
import type { LocalBuffer } from "./sync/store";
import type { Screen } from "./ui/dom";

const STORAGE_ERROR =
  "This browser can't store audio on the phone, so Rearview can't record safely here. Try another browser, or leave private browsing.";

/** Holds the app state and picks the screen. No framework: each render rebuilds one screen. */
export class App {
  private readonly api: Api;
  private user: User | null = null;
  private authKnown = false;
  private session: RecordingSession | null = null;
  private finishing: Promise<void> | null = null;
  private screen: Screen | null = null;
  /** Set during account deletion: no resend may recreate a stop on the server meanwhile. */
  private deletingAccount = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly auth: AuthService,
    private readonly buffer: LocalBuffer | null,
  ) {
    this.api = createApi(auth.getToken);
    window.addEventListener("hashchange", () => this.render());
    window.addEventListener("online", () => this.resend());
    auth.onChange((user) => {
      this.user = user;
      this.authKnown = true;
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
    if (!user) return signInScreen(() => this.auth.signIn());
    // While recording, every route shows the player.
    const session = this.session;
    if (session) {
      return recordingScreen({
        startedAt: session.startedAt,
        onStop: () => this.stop(session),
      });
    }
    const route = parseRoute(location.hash);
    switch (route.name) {
      case "home":
        return homeScreen({
          onStart: () => this.start(user),
          storageError: this.buffer ? null : STORAGE_ERROR,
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
      case "voice":
        return voiceScreen();
    }
  }

  /** Runs inside the Start tap (see RecordingSession.start). */
  private async start(user: User): Promise<string | null> {
    if (!this.buffer) return STORAGE_ERROR;
    const result = await RecordingSession.start({
      api: this.api,
      buffer: this.buffer,
      ownerUid: user.uid,
    });
    if (!result.ok) return result.message;
    this.session = result.session;
    this.render();
    return null;
  }

  private stop(session: RecordingSession): void {
    this.session = null;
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
        clearSpeechSettings();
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
