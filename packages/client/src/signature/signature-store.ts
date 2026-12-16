/*
 * The voice signature lives on this phone only: each phone's mic picks up a voice differently.
 * It is kept per user, so a second account on the same phone records its own.
 */

const DB_NAME = "rearview-signature";
const DB_VERSION = 1;
const SIGNATURES = "signatures";

export interface VoiceSignature {
  /** Firebase user ID. */
  uid: string;
  /** 16 kHz mono 16-bit WAV, accepted by the server's check. */
  wav: ArrayBuffer;
  /** Date.now() when saved. */
  recordedAt: number;
}

export interface SignatureStore {
  load(uid: string): Promise<VoiceSignature | null>;
  /** Replaces the user's signature. */
  save(signature: VoiceSignature): Promise<void>;
  /** Removes every signature on this phone (account deletion). */
  clear(): Promise<void>;
}

function isVoiceSignature(value: unknown): value is VoiceSignature {
  return (
    typeof value === "object" &&
    value !== null &&
    "uid" in value &&
    typeof value.uid === "string" &&
    "wav" in value &&
    value.wav instanceof ArrayBuffer &&
    "recordedAt" in value &&
    typeof value.recordedAt === "number"
  );
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

/** Resolves once a write transaction is committed. */
function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class IndexedDbSignatureStore implements SignatureStore {
  private constructor(private readonly db: IDBDatabase) {}

  static open(): Promise<IndexedDbSignatureStore> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(SIGNATURES, { keyPath: "uid" });
      };
      request.onsuccess = () =>
        resolve(new IndexedDbSignatureStore(request.result));
      request.onerror = () =>
        reject(request.error ?? new Error("cannot open IndexedDB"));
    });
  }

  async load(uid: string): Promise<VoiceSignature | null> {
    const store = this.db
      .transaction(SIGNATURES, "readonly")
      .objectStore(SIGNATURES);
    const value: unknown = await promisify(store.get(uid));
    if (value === undefined) return null;
    if (!isVoiceSignature(value)) {
      throw new Error("stored voice signature has an unexpected shape");
    }
    return value;
  }

  save(signature: VoiceSignature): Promise<void> {
    const transaction = this.db.transaction(SIGNATURES, "readwrite");
    transaction.objectStore(SIGNATURES).put(signature);
    return committed(transaction);
  }

  clear(): Promise<void> {
    const transaction = this.db.transaction(SIGNATURES, "readwrite");
    transaction.objectStore(SIGNATURES).clear();
    return committed(transaction);
  }
}
