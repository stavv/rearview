import { DurableObject } from "cloudflare:workers";
import {
  type AudioWindowHeader,
  type DegradedReason,
  decodeAudioFrame,
  type EncounterSummary,
  parseClientTextMessage,
  type StopListItem,
  TICKET_PARAM,
} from "@rearview/shared";
import { gatewayRun } from "../ai/gateway-run";
import type { RunModel } from "../ai/run-model";
import type { Coach, PastTurn } from "../coach/types";
import { workersAiCoach } from "../coach/workers-ai-coach";
import {
  audioKey,
  audioPrefix,
  corpusLookupTimeoutMs,
  interruptTimeoutMs,
  signatureKey,
} from "../config";
import {
  type SectionFinder,
  VECTOR_LOOKUP,
  vectorFinder,
} from "../corpus/find-sections";
import { loadCorpus } from "../corpus/load";
import type { Corpus } from "../corpus/types";
import { sha256Hex } from "../lib/hash";
import { advanceTurns } from "../speech/turns";
import { type SpeechToText, workersAiSpeechToText } from "../speech/whisper";
import type { TimedWord } from "../speech/words";
import type { EncounterLog } from "../summary/types";
import { decideCoaching, recordDecision } from "./coaching";
import {
  type AudioBucket,
  type DeleteResult,
  deleteAudio,
  deletedOwner,
  markDeleted,
} from "./deletion";
import {
  type EncounterRow,
  insertEncounter,
  markNeedsSummary,
  readEncounter,
  recordActivity,
  setStatus,
  toStatus,
} from "./encounter-row";
import { readLog } from "./log";
import { createSchema } from "./schema";
import {
  CLOSE_DELETED,
  CLOSE_REPLACED,
  CLOSE_STORAGE_FAILED,
  send,
} from "./socket";
import { requestSummary, startWorkflow } from "./summary-schedule";
import { readSummary, saveSummary } from "./summary-store";
import { consumeTicket, issueTicket } from "./tickets";
import { type AudioTail, transcribeWindow } from "./transcription";
import { hasWindow, insertWindow } from "./windows";

export type OpenResult =
  | { ok: true; ticket: string; created: boolean }
  | { ok: false; reason: "not_owner" };

/**
 * One per encounter: live WebSocket, incident log, audio intake. This class only coordinates;
 * the work lives in the modules next to it.
 */
export class EncounterSession extends DurableObject<Env> {
  /** Public so tests can swap in a fake; Workers AI otherwise. */
  speechToText: SpeechToText;

  /** Public so tests can swap in a fake; Workers AI otherwise. */
  coach: Coach;

  /** Public so tests can swap in their own; the bundled jurisdiction otherwise. */
  corpus: Corpus;

  /** Public so tests can use the keyword lookup; Vectorize (keyword lookup on failure) otherwise. */
  findSections: SectionFinder;

  /** Public so tests can slow it down; the R2 bucket otherwise. */
  audio: AudioBucket;

  /** STT runs one window at a time, in arrival order, so each sees the previous one's result. */
  private transcription: Promise<void> = Promise.resolve();

  /** LLM calls run one turn at a time, apart from STT, so a slow call never delays transcription. */
  private coaching: Promise<void> = Promise.resolve();

  /** Words of the turn still going; in memory only, like the context below. */
  private pendingTurn: TimedWord[] = [];
  private recentTurns: PastTurn[] = [];

  /** The previous window's last samples, kept in memory only; lost on eviction (then no overlap). */
  private previousTail: AudioTail | null = null;

  /** Each failure is announced once per DO lifetime; the client speaks one safe line for it. */
  private readonly degradedSent = new Set<DegradedReason>();

  /** Windows being stored right now; a delete waits for them, so no upload lands after it. */
  private readonly receiving = new Set<Promise<void>>();

  /** True while deleteStop runs: new windows are refused. */
  private deleting = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const run: RunModel = gatewayRun(env.AI, env.AI_GATEWAY_ID);
    this.speechToText = workersAiSpeechToText(run, env.STT_MODEL);
    this.coach = workersAiCoach(run, env.LLM_MODEL);
    this.corpus = loadCorpus();
    this.findSections = vectorFinder(run, env.EMBED_MODEL, env.CORPUS_INDEX, {
      ...VECTOR_LOOKUP,
      timeoutMs: corpusLookupTimeoutMs(env),
    });
    this.audio = env.AUDIO;
    createSchema(ctx.storage.sql);
  }

  private get sql(): SqlStorage {
    return this.ctx.storage.sql;
  }

  /**
   * Creates the encounter on first call, then issues a single-use WebSocket ticket.
   * Called on Start and again on every reconnect. Another user's encounter is refused.
   */
  async open(
    encounterId: string,
    owner: string,
    nowMs: number = Date.now(),
  ): Promise<OpenResult> {
    // A phone may still resend audio of a deleted stop; it must not come back.
    if (deletedOwner(this.sql) !== null)
      return { ok: false, reason: "not_owner" };
    const existing = readEncounter(this.sql);
    if (existing !== null && existing.encounter_id !== encounterId) {
      throw new Error(
        `Durable Object holds ${existing.encounter_id}, not ${encounterId}`,
      );
    }
    if (existing !== null && existing.owner !== owner) {
      return { ok: false, reason: "not_owner" };
    }
    if (existing === null) {
      insertEncounter(this.sql, encounterId, owner, nowMs);
      // Even a client that dies before its first window gets its encounter closed.
      await this.ctx.storage.setAlarm(nowMs + interruptTimeoutMs(this.env));
    }
    const ticket = issueTicket(this.sql, nowMs);
    return { ok: true, ticket, created: existing === null };
  }

  /** WebSocket upgrade, already routed here by the Worker. The ticket is burned on first use. */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const ticket = new URL(request.url).searchParams.get(TICKET_PARAM);
    if (ticket === null || !consumeTicket(this.sql, ticket, Date.now())) {
      return new Response("Invalid or expired ticket", { status: 401 });
    }
    // One live connection per encounter: a reconnect replaces the old socket.
    for (const old of this.ctx.getWebSockets()) {
      old.close(CLOSE_REPLACED, "Replaced by a newer connection");
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message === "string") {
      const parsed = parseClientTextMessage(message);
      if (!parsed.ok) {
        console.error(`Dropped invalid text message: ${parsed.error}`);
        return;
      }
      if (parsed.value.type === "end") await this.end(ws);
      return;
    }
    const frame = decodeAudioFrame(message);
    if (!frame.ok) {
      // A resend would carry the same bytes, so closing would only loop; drop and log.
      console.error(`Dropped invalid audio frame: ${frame.error}`);
      return;
    }
    const receipt = this.receiveWindow(ws, frame.value.header, frame.value.wav);
    this.receiving.add(receipt);
    try {
      await receipt;
    } finally {
      this.receiving.delete(receipt);
    }
  }

  /** Flow 2: store the window (R2 first, then the log row), then ack. A resend is only acked. */
  private async receiveWindow(
    ws: WebSocket,
    header: AudioWindowHeader,
    wav: Uint8Array,
  ): Promise<void> {
    if (this.deleting) return;
    const encounter = this.requireEncounter();
    const nowMs = Date.now();
    await this.ctx.storage.setAlarm(nowMs + interruptTimeoutMs(this.env));
    recordActivity(this.sql, nowMs);

    if (!hasWindow(this.sql, header.seq)) {
      const key = audioKey(encounter.encounter_id, header.seq);
      const sha256 = await sha256Hex(wav);
      try {
        // R2 checks the bytes against the hash we computed.
        await this.audio.put(key, wav, {
          sha256,
          httpMetadata: { contentType: "audio/wav" },
        });
      } catch (error) {
        console.error(`Storing window ${header.seq} failed`, error);
        ws.close(CLOSE_STORAGE_FAILED, "Storage failed");
        return;
      }
      // The stop is being deleted; deleteStop removes this object after we return.
      if (this.deleting) return;
      // Two resends of one seq can both reach this point; the first row wins.
      const inserted = insertWindow(this.sql, header, key, sha256, nowMs);
      markNeedsSummary(this.sql);
      if (inserted) {
        this.transcription = this.transcription
          .then(() => this.transcribe(header, wav))
          .catch((error: unknown) => {
            // Logged, not rethrown: a rejected chain would skip every later window.
            console.error(`Processing window ${header.seq} failed`, error);
          });
      }
    }
    send(ws, { type: "ack", seq: header.seq });
  }

  /**
   * The log for summary `revision`, after pending STT has finished; null when the stop was
   * deleted, or a newer revision was requested since (that run covers this one).
   */
  async getLog(revision: number): Promise<EncounterLog | null> {
    await this.settled();
    const encounter = readEncounter(this.sql);
    if (encounter === null || revision < encounter.summary_revision)
      return null;
    return readLog(this.sql, encounter);
  }

  /** Stores a summary unless a newer revision is already stored. Safe to repeat. */
  async saveSummary(summary: EncounterSummary): Promise<void> {
    // A summary run that was still going when the stop was deleted writes nothing.
    if (readEncounter(this.sql) === null) return;
    saveSummary(this.sql, summary);
  }

  /**
   * Deletes the stop for good: its audio in R2, then everything in storage. Leaves only a marker
   * so the ID can't be created again. Refused while the stop is open, unless `force` (account
   * deletion). Safe to repeat for the same owner.
   */
  async deleteStop(
    uid: string,
    { force }: { force: boolean } = { force: false },
  ): Promise<DeleteResult> {
    const encounter = readEncounter(this.sql);
    if (encounter === null) {
      return deletedOwner(this.sql) === uid
        ? { ok: true }
        : { ok: false, reason: "not_found" };
    }
    if (encounter.owner !== uid) return { ok: false, reason: "not_found" };
    if (toStatus(encounter.status) === "open" && !force) {
      return { ok: false, reason: "open" };
    }
    this.deleting = true;
    try {
      for (const ws of this.ctx.getWebSockets()) {
        ws.close(CLOSE_DELETED, "Stop deleted");
      }
      // Uploads in flight first (their R2 objects must exist before we list), then STT and
      // coaching, so nothing writes after the wipe.
      await Promise.allSettled([...this.receiving]);
      await this.settled();
      await deleteAudio(this.audio, audioPrefix(encounter.encounter_id));
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      createSchema(this.sql);
      markDeleted(this.sql, uid, Date.now());
      return { ok: true };
    } finally {
      this.deleting = false;
    }
  }

  /**
   * Stores this stop's copy of the voice signature in R2, for the summary. False when the stop
   * isn't `uid`'s or is being deleted. Safe to repeat: the same key is overwritten.
   */
  async saveSignature(uid: string, wav: Uint8Array): Promise<boolean> {
    const encounter = readEncounter(this.sql);
    if (encounter === null || encounter.owner !== uid || this.deleting)
      return false;
    const key = signatureKey(encounter.encounter_id);
    // Tracked from the first await, so a delete that starts meanwhile waits for it.
    const storing = (async () => {
      await this.audio.put(key, wav, {
        sha256: await sha256Hex(wav),
        httpMetadata: { contentType: "audio/wav" },
      });
    })();
    this.receiving.add(storing);
    try {
      await storing;
    } finally {
      this.receiving.delete(storing);
    }
    return true;
  }

  /** True when `uid` owns this encounter. False for an encounter that doesn't exist. */
  ownedBy(uid: string): boolean {
    return readEncounter(this.sql)?.owner === uid;
  }

  /** The Stops screen row, for the owner only. */
  stopFor(uid: string): StopListItem | null {
    const encounter = readEncounter(this.sql);
    if (encounter === null || encounter.owner !== uid) return null;
    return {
      encounterId: encounter.encounter_id,
      startedAt: encounter.started_at,
      status: toStatus(encounter.status),
      summaryReady: readSummary(this.sql) !== null,
    };
  }

  /** The newest summary, for the owner only; null when not theirs or not ready. */
  summaryFor(uid: string): EncounterSummary | null {
    return this.ownedBy(uid) ? readSummary(this.sql) : null;
  }

  /** The newest stored summary, or null while none is ready. */
  getSummary(): EncounterSummary | null {
    return readSummary(this.sql);
  }

  /** Resolves once every window received so far has been through STT and coaching. */
  async settled(): Promise<void> {
    await this.transcription;
    await this.coaching;
  }

  /** STT for one window, then turn tracking. A failure is announced once. */
  private async transcribe(
    header: AudioWindowHeader,
    wav: Uint8Array,
  ): Promise<void> {
    const result = await transcribeWindow(
      this.sql,
      this.speechToText,
      this.previousTail,
      header,
      wav,
    );
    this.previousTail = result.tail;
    if (result.words === null) {
      // Unknown speech, so turns are left as they are.
      this.announce("stt_failed");
      return;
    }
    this.followTurns(header, result.words);
  }

  /** Flow 3: a pause of ~1 s ends a turn; each ended turn goes to the LLM once. */
  private followTurns(header: AudioWindowHeader, words: TimedWord[]): void {
    const progress = advanceTurns(this.pendingTurn, words, header.tEndMs);
    this.pendingTurn = progress.pending;
    for (const turn of progress.completed) {
      this.coaching = this.coaching
        .then(() => this.coachTurn(turn))
        .catch((error: unknown) => {
          // Logged, not rethrown: a rejected chain would block every later turn and the summary.
          console.error("Coaching a turn failed", error);
        });
    }
  }

  /** Labels the turn's windows and speaks a coaching line if the LLM gives one. */
  private async coachTurn(turn: TimedWord[]): Promise<void> {
    const encounter = this.requireEncounter();
    const outcome = await decideCoaching(
      {
        coach: this.coach,
        corpus: this.corpus,
        findSections: this.findSections,
      },
      encounter,
      this.recentTurns,
      turn,
      Date.now(),
    );
    if (outcome.kind === "skipped") return;
    if (outcome.kind === "failed") {
      this.announce(outcome.reason);
      return;
    }
    this.recentTurns = outcome.recentTurns;
    const line = recordDecision(this.sql, turn, outcome.decision);
    if (line !== null) {
      for (const ws of this.ctx.getWebSockets()) send(ws, line);
    }
  }

  /** Sends `degraded` to the live socket, once per reason. */
  private announce(reason: DegradedReason): void {
    if (this.degradedSent.has(reason)) return;
    this.degradedSent.add(reason);
    for (const ws of this.ctx.getWebSockets())
      send(ws, { type: "degraded", reason });
  }

  /** Flow 5: the user confirmed Stop. */
  private async end(ws: WebSocket): Promise<void> {
    const encounter = this.requireEncounter();
    setStatus(this.sql, "closed");
    if (encounter.needs_summary === 1 || encounter.summary_revision === 0) {
      await requestSummary(this.ctx.storage, this.env.ENCOUNTER_SUMMARY);
    }
    send(ws, { type: "ended", status: "closed" });
  }

  /**
   * Fires 2 minutes (config) after the last window, or later to retry a summary start.
   * Open and silent → interrupted, summarized. Closed or interrupted with late windows → re-summarized.
   */
  override async alarm(): Promise<void> {
    const encounter = readEncounter(this.sql);
    if (encounter === null) return;
    const nowMs = Date.now();
    const storage = this.ctx.storage;
    const workflow = this.env.ENCOUNTER_SUMMARY;
    if (encounter.started_revision < encounter.summary_revision) {
      await startWorkflow(
        storage,
        workflow,
        encounter.encounter_id,
        encounter.summary_revision,
      );
    }
    const status = toStatus(encounter.status);
    if (status === "open") {
      const due = encounter.last_activity_at + interruptTimeoutMs(this.env);
      if (nowMs < due) {
        await storage.setAlarm(due);
        return;
      }
      setStatus(this.sql, "interrupted");
      await requestSummary(storage, workflow);
      return;
    }
    if (encounter.needs_summary === 1) await requestSummary(storage, workflow);
  }

  private requireEncounter(): EncounterRow {
    const row = readEncounter(this.sql);
    // A socket exists only after open() created the row.
    if (row === null) throw new Error("Encounter does not exist");
    return row;
  }
}
