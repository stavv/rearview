import type { Api } from "../api/api";
import { CAPTURE_RATE, Capture } from "../audio/capture";
import { encodeWav } from "../audio/wav";
import type { AudioWindow } from "../audio/windower";
import {
  backoffDelay,
  SIGNATURE_UPLOAD_ATTEMPTS,
  SIGNATURE_UPLOAD_BACKOFF,
} from "../sync/backoff";
import { EncounterLink } from "../sync/link";
import type { LocalBuffer, StoredWindow } from "../sync/store";
import type { ToastContent } from "../ui/toast";
import { AlertMonitor, LINES, type Utterance } from "./alerts";
import type { TimedLine } from "./line-feed";
import { appLine, coachLine, degradedLine, logEntry } from "./line-output";
import { WakeLockKeeper } from "./wake-lock";

/** How long Stop waits for the last acks before sending `end`. */
const STOP_ACK_TIMEOUT_MS = 10_000;
/** How long Stop waits for the server's `ended` before closing the socket. */
const ENDED_TIMEOUT_MS = 5_000;
const TICK_MS = 1_000;

export interface SessionDeps {
  api: Api;
  buffer: LocalBuffer;
  ownerUid: string;
  /** This phone's voice signature (WAV). The stop gets a copy so its summary can find the user's voice. */
  signature: Uint8Array<ArrayBuffer>;
  /** Where lines go: toasts in covert mode, the coaching screen otherwise. */
  showLine(line: TimedLine): void;
}

export type StartResult =
  { ok: true; session: RecordingSession } | { ok: false; message: string };

/**
 * One stop, from Start to Stop. Recording never waits for the network: capture runs into the
 * local buffer while the link connects in the background.
 */
export class RecordingSession {
  readonly encounterId = crypto.randomUUID();
  readonly startedAt = Date.now();
  private capture: Capture | null = null;
  private readonly link: EncounterLink;
  private readonly monitor = new AlertMonitor(Date.now());
  private readonly wakeLock = new WakeLockKeeper();
  private readonly saves = new Set<Promise<void>>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private stopping: Promise<void> | null = null;
  private signatureSent = false;
  private signatureSending = false;
  private signatureFailures = 0;
  private signatureRetry: ReturnType<typeof setTimeout> | null = null;

  private constructor(private readonly deps: SessionDeps) {
    this.link = new EncounterLink(this.encounterId, deps.api, deps.buffer, {
      onOpen: () => {
        this.monitor.socketOpened();
        // A new connection gets a full set of retries.
        this.signatureFailures = 0;
        this.sendSignature();
      },
      onClose: () => this.monitor.socketClosed(Date.now()),
      onAck: (seq) => this.monitor.acked(seq, Date.now()),
      onCoach: (message) => {
        this.monitor.spoke(Date.now());
        this.show(coachLine(message));
      },
      onDegraded: (reason) => {
        const line = this.monitor.degraded(reason, Date.now());
        if (line) this.show(degradedLine(line, reason));
      },
      onFatal: (error) => {
        // The monitor announces the lost connection; the audio stays on the device.
        console.error("Live connection refused", error);
      },
    });
  }

  /**
   * Gives the stop its copy of the voice signature once the stop exists on the server (the
   * socket is open). A failure is retried with backoff while recording, a few times per
   * connection; each new connection starts again. Not sent after Stop: then the summary still
   * separates voices, but nobody is matched to the user by voice.
   */
  private sendSignature(): void {
    if (this.signatureSent || this.signatureSending) return;
    this.signatureSending = true;
    this.deps.api
      .putSignature(this.encounterId, this.deps.signature)
      .then(() => {
        this.signatureSent = true;
      })
      .catch((error: unknown) => {
        this.signatureFailures++;
        const retry =
          this.stopping === null &&
          this.signatureFailures < SIGNATURE_UPLOAD_ATTEMPTS;
        console.error(
          retry
            ? "Sending the voice signature failed; retrying"
            : "Sending the voice signature failed; retrying on the next connection",
          error,
        );
        if (retry) this.retrySignature();
      })
      .finally(() => {
        this.signatureSending = false;
      });
  }

  private retrySignature(): void {
    if (this.signatureRetry !== null) return;
    this.signatureRetry = setTimeout(
      () => {
        this.signatureRetry = null;
        this.sendSignature();
      },
      backoffDelay(this.signatureFailures - 1, SIGNATURE_UPLOAD_BACKOFF),
    );
  }

  /**
   * Call synchronously from the Start tap: the audio context must begin inside the user
   * gesture. Fails only when the mic can't be opened.
   */
  static async start(deps: SessionDeps): Promise<StartResult> {
    const session = new RecordingSession(deps);
    try {
      const context = Capture.createContext();
      session.capture = await Capture.start(context, {
        onWindow: (window) => session.onWindow(window),
        onMicLost: (reason) => session.onMicLost(reason),
      });
    } catch (error) {
      console.error("Microphone unavailable", error);
      session.show(appLine({ text: LINES.micUnavailable, quiet: false }));
      return {
        ok: false,
        message:
          "Rearview can't use the microphone, so it is not recording. Allow microphone access for this site, then tap Start again.",
      };
    }
    session.begin();
    return { ok: true, session };
  }

  /** Ends the stop. Safe to call more than once. */
  stop(): Promise<void> {
    this.stopping ??= this.finish();
    return this.stopping;
  }

  private begin(): void {
    this.say({ text: LINES.start, quiet: false });
    this.track(
      this.deps.buffer.putEncounter({
        encounterId: this.encounterId,
        ownerUid: this.deps.ownerUid,
        startedAt: this.startedAt,
        stoppedByUser: false,
        endSent: false,
      }),
    );
    this.wakeLock.acquire().catch((error: unknown) => {
      console.warn("Wake lock failed", error);
    });
    this.link.start();
    this.ticker = setInterval(() => {
      // Nothing is spoken during a stop, so speech is never playing.
      this.say(this.monitor.tick(Date.now(), false));
    }, TICK_MS);
    window.addEventListener("pagehide", this.onPageHide);
  }

  private async finish(): Promise<void> {
    window.removeEventListener("pagehide", this.onPageHide);
    if (this.ticker !== null) clearInterval(this.ticker);
    if (this.signatureRetry !== null) clearTimeout(this.signatureRetry);
    const { buffer } = this.deps;

    try {
      await this.capture?.stop();
    } catch (error) {
      console.error("Capture did not stop cleanly", error);
    }
    await this.allSaved();
    await this.record(
      buffer.updateEncounter(this.encounterId, { stoppedByUser: true }),
    );

    const allAcked = await this.link.waitForAcks(STOP_ACK_TIMEOUT_MS);
    if (!allAcked) {
      console.warn("Some windows are not acked; they stay on the device");
    }
    const endSent = this.link.sendEnd();
    await this.wakeLock.release();
    let ended = false;
    if (endSent) {
      await this.record(
        buffer.updateEncounter(this.encounterId, { endSent: true }),
      );
      ended = await this.link.waitForEnded(ENDED_TIMEOUT_MS);
      if (!ended) {
        // The socket may have dropped before the server read `end`: resend sends it again.
        await this.record(
          buffer.updateEncounter(this.encounterId, { endSent: false }),
        );
      }
    }
    this.link.close();
    if (allAcked && ended) {
      await this.record(buffer.deleteEncounter(this.encounterId));
    }
  }

  private onWindow(window: AudioWindow): void {
    const stored: StoredWindow = {
      encounterId: this.encounterId,
      seq: window.seq,
      tStartMs: window.tStartMs,
      tEndMs: window.tEndMs,
      wav: encodeWav(window.samples, CAPTURE_RATE).buffer,
      savedAt: Date.now(),
    };
    this.track(this.saveThenSend(stored));
  }

  /** Saved to the device first, so nothing is lost if sending fails. */
  private async saveThenSend(window: StoredWindow): Promise<void> {
    this.monitor.windowSaved(window.seq, Date.now());
    try {
      await this.deps.buffer.putWindow(window);
    } catch (error) {
      console.error(`Could not store window ${window.seq} locally`, error);
      this.link.sendUnbuffered(window);
      return;
    }
    this.link.windowSaved();
  }

  private onMicLost(reason: string): void {
    console.error("Microphone lost:", reason);
    this.say(this.monitor.micEnded(Date.now()));
  }

  /** Best effort: the page may be going away, so cut and send what is buffered. */
  private readonly onPageHide = (): void => {
    this.capture?.flush().catch((error: unknown) => {
      console.error("Flush on pagehide failed", error);
    });
  };

  private say(line: Utterance | null): void {
    if (line) this.show(appLine(line));
  }

  /** Every line is logged, then shown; see line-output.ts for why nothing is spoken. */
  private show(line: ToastContent): void {
    console.info(logEntry(line, new Date()));
    this.deps.showLine({ ...line, atMs: Date.now() - this.startedAt });
  }

  private track(promise: Promise<void>): void {
    const tracked = promise
      .catch((error: unknown) => {
        console.error("Saving to the local buffer failed", error);
      })
      .finally(() => this.saves.delete(tracked));
    this.saves.add(tracked);
  }

  private async allSaved(): Promise<void> {
    await Promise.all([...this.saves]);
  }

  /** Runs a local-buffer update whose failure must not stop the Stop sequence. */
  private async record(promise: Promise<void>): Promise<void> {
    try {
      await promise;
    } catch (error) {
      console.error("Local buffer update failed", error);
    }
  }
}
