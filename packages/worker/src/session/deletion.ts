/** R2 deletes at most this many keys per call. */
const R2_DELETE_BATCH = 1000;

/** The R2 calls the session makes. R2Bucket fits; tests pass a wrapper. */
export interface AudioBucket {
  put(key: string, value: Uint8Array, options: R2PutOptions): Promise<unknown>;
  list(options: R2ListOptions): Promise<R2Objects>;
  delete(keys: string[]): Promise<void>;
}

export type DeleteResult =
  { ok: true } | { ok: false; reason: "not_found" | "open" };

/** Deletes every object under `prefix`, page by page. */
export async function deleteAudio(
  bucket: AudioBucket,
  prefix: string,
): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({
      prefix,
      limit: R2_DELETE_BATCH,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const keys = page.objects.map((object) => object.key);
    if (keys.length > 0) await bucket.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
}

/** Leaves the marker that keeps a deleted stop's ID from being created again. */
export function markDeleted(sql: SqlStorage, uid: string, nowMs: number): void {
  sql.exec(
    "INSERT INTO deleted (id, owner, deleted_at) VALUES (1, ?, ?)",
    uid,
    nowMs,
  );
}

/** Who deleted this stop, or null when it was never deleted. */
export function deletedOwner(sql: SqlStorage): string | null {
  return (
    sql.exec<{ owner: string }>("SELECT owner FROM deleted").toArray()[0]
      ?.owner ?? null
  );
}
