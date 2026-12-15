/**
 * Keeps the screen on while recording. The browser drops the lock whenever the page is
 * hidden, so it is taken again when the page becomes visible.
 */
export class WakeLockKeeper {
  private sentinel: WakeLockSentinel | null = null;
  private active = false;

  async acquire(): Promise<void> {
    this.active = true;
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    await this.request();
  }

  async release(): Promise<void> {
    this.active = false;
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (!sentinel || sentinel.released) return;
    try {
      await sentinel.release();
    } catch (error) {
      console.warn("Could not release the wake lock", error);
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (!this.active || document.visibilityState !== "visible") return;
    if (this.sentinel && !this.sentinel.released) return;
    this.request().catch((error: unknown) => {
      console.warn("Wake lock request failed", error);
    });
  };

  /** Never rejects for an unsupported or refused lock: recording goes on without it. */
  private async request(): Promise<void> {
    if (!("wakeLock" in navigator)) {
      console.warn("Wake Lock API not supported; the screen may turn off");
      return;
    }
    try {
      this.sentinel = await navigator.wakeLock.request("screen");
    } catch (error) {
      console.warn("Wake lock refused", error);
    }
  }
}
