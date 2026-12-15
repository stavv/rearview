/*
 * The local buffer (IndexedDB). A window is saved here before it is sent and deleted only when
 * the server acks it, so audio survives a lost connection or a reload.
 */

const DB_NAME = "rearview";
const DB_VERSION = 1;
const WINDOWS = "windows";
const ENCOUNTERS = "encounters";

export interface StoredWindow {
  encounterId: string;
  seq: number;
  tStartMs: number;
  tEndMs: number;
  wav: ArrayBuffer;
  /** Date.now() when saved. */
  savedAt: number;
}

export interface StoredEncounter {
  encounterId: string;
  /** Firebase user ID; only this user's session resends the windows. */
  ownerUid: string;
  startedAt: number;
  /** The user confirmed Stop. */
  stoppedByUser: boolean;
  /** `{ type: "end" }` reached an open socket. */
  endSent: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStoredWindow(value: unknown): value is StoredWindow {
  return (
    isRecord(value) &&
    typeof value.encounterId === "string" &&
    typeof value.seq === "number" &&
    typeof value.tStartMs === "number" &&
    typeof value.tEndMs === "number" &&
    value.wav instanceof ArrayBuffer &&
    typeof value.savedAt === "number"
  );
}

function isStoredEncounter(value: unknown): value is StoredEncounter {
  return (
    isRecord(value) &&
    typeof value.encounterId === "string" &&
    typeof value.ownerUid === "string" &&
    typeof value.startedAt === "number" &&
    typeof value.stoppedByUser === "boolean" &&
    typeof value.endSent === "boolean"
  );
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** Keys from [encounterId, afterSeq + 1] to the end of that encounter. */
function windowRange(encounterId: string, afterSeq: number): IDBKeyRange {
  return IDBKeyRange.bound(
    [encounterId, afterSeq + 1],
    [encounterId, Number.MAX_SAFE_INTEGER],
  );
}

/** The local buffer as the rest of the app uses it; tests pass an in-memory fake. */
export interface LocalBuffer {
  putEncounter(encounter: StoredEncounter): Promise<void>;
  updateEncounter(
    encounterId: string,
    change: Partial<Pick<StoredEncounter, "stoppedByUser" | "endSent">>,
  ): Promise<void>;
  deleteEncounter(encounterId: string): Promise<void>;
  /** Drops a stop and all its windows, sent or not (the stop was deleted). */
  forgetEncounter(encounterId: string): Promise<void>;
  /** Drops everything (the account was deleted). */
  clear(): Promise<void>;
  encounters(): Promise<StoredEncounter[]>;
  putWindow(window: StoredWindow): Promise<void>;
  deleteWindow(encounterId: string, seq: number): Promise<void>;
  /** Unacked windows with seq > afterSeq, in seq order. */
  windowsAfter(encounterId: string, afterSeq: number): Promise<StoredWindow[]>;
  countWindows(encounterId: string): Promise<number>;
}

export class IndexedDbBuffer implements LocalBuffer {
  private constructor(private readonly db: IDBDatabase) {}

  static open(): Promise<IndexedDbBuffer> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore(WINDOWS, { keyPath: ["encounterId", "seq"] });
        db.createObjectStore(ENCOUNTERS, { keyPath: "encounterId" });
      };
      request.onsuccess = () => resolve(new IndexedDbBuffer(request.result));
      request.onerror = () =>
        reject(request.error ?? new Error("cannot open IndexedDB"));
      request.onblocked = () =>
        reject(new Error("IndexedDB upgrade blocked by another tab"));
    });
  }

  async putEncounter(encounter: StoredEncounter): Promise<void> {
    const tx = this.db.transaction(ENCOUNTERS, "readwrite");
    tx.objectStore(ENCOUNTERS).put(encounter);
    await done(tx);
  }

  async updateEncounter(
    encounterId: string,
    change: Partial<Pick<StoredEncounter, "stoppedByUser" | "endSent">>,
  ): Promise<void> {
    const tx = this.db.transaction(ENCOUNTERS, "readwrite");
    const store = tx.objectStore(ENCOUNTERS);
    const current: unknown = await promisify(store.get(encounterId));
    if (isStoredEncounter(current)) store.put({ ...current, ...change });
    await done(tx);
  }

  async deleteEncounter(encounterId: string): Promise<void> {
    const tx = this.db.transaction(ENCOUNTERS, "readwrite");
    tx.objectStore(ENCOUNTERS).delete(encounterId);
    await done(tx);
  }

  /** Drops a stop and all its windows, sent or not (the stop was deleted). */
  async forgetEncounter(encounterId: string): Promise<void> {
    const tx = this.db.transaction([ENCOUNTERS, WINDOWS], "readwrite");
    tx.objectStore(ENCOUNTERS).delete(encounterId);
    tx.objectStore(WINDOWS).delete(windowRange(encounterId, -1));
    await done(tx);
  }

  /** Drops everything (the account was deleted). */
  async clear(): Promise<void> {
    const tx = this.db.transaction([ENCOUNTERS, WINDOWS], "readwrite");
    tx.objectStore(ENCOUNTERS).clear();
    tx.objectStore(WINDOWS).clear();
    await done(tx);
  }

  async encounters(): Promise<StoredEncounter[]> {
    const tx = this.db.transaction(ENCOUNTERS, "readonly");
    const all: unknown[] = await promisify(tx.objectStore(ENCOUNTERS).getAll());
    return all.filter(isStoredEncounter);
  }

  async putWindow(window: StoredWindow): Promise<void> {
    const tx = this.db.transaction(WINDOWS, "readwrite");
    tx.objectStore(WINDOWS).put(window);
    await done(tx);
  }

  async deleteWindow(encounterId: string, seq: number): Promise<void> {
    const tx = this.db.transaction(WINDOWS, "readwrite");
    tx.objectStore(WINDOWS).delete([encounterId, seq]);
    await done(tx);
  }

  /** Unacked windows with seq > afterSeq, in seq order. */
  async windowsAfter(
    encounterId: string,
    afterSeq: number,
  ): Promise<StoredWindow[]> {
    const tx = this.db.transaction(WINDOWS, "readonly");
    const all: unknown[] = await promisify(
      tx.objectStore(WINDOWS).getAll(windowRange(encounterId, afterSeq)),
    );
    return all.filter(isStoredWindow);
  }

  async countWindows(encounterId: string): Promise<number> {
    const tx = this.db.transaction(WINDOWS, "readonly");
    return promisify(
      tx.objectStore(WINDOWS).count(windowRange(encounterId, -1)),
    );
  }
}
