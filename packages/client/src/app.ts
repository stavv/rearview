import type { User } from "firebase/auth";
import { type Api, createApi } from "./api";
import type { AuthService } from "./auth";
import type { Screen } from "./dom";
import { resendPending } from "./resend";
import { parseRoute, routes } from "./router";
import { accountScreen } from "./screens/account";
import { homeScreen } from "./screens/home";
import { recordingScreen } from "./screens/recording";
import { messageScreen, signInScreen } from "./screens/signin";
import { stopsScreen } from "./screens/stops";
import { summaryScreen } from "./screens/summary";
import { voiceScreen } from "./screens/voice";
import { RecordingSession } from "./session";
import type { LocalBuffer } from "./store";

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
          finishing: this.finishing,
        });
      case "summary":
        return summaryScreen(this.api, route.encounterId);
      case "account":
        return accountScreen({ user, onSignOut: () => this.auth.signOut() });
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

  private navigate(hash: string): void {
    if (location.hash === hash) this.render();
    else location.hash = hash;
  }

  /** Uploads audio left on the device by earlier stops. */
  private resend(): void {
    const user = this.user;
    if (!user || !this.buffer || this.finishing) return;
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
