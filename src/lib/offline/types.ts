/** A synced record as stored locally and exchanged with POST /sync/push + GET /sync/pull. */
export interface SyncRecord {
  collection: string;
  /** Client-generated UUID, stable for the life of the record. */
  id: string;
  /** Feature payload (never contains id/updatedAt/deletedAt). */
  data: Record<string, unknown>;
  /** Milliseconds; last-write-wins key. */
  updatedAt: number;
  /** Tombstone timestamp; null while the record is live. */
  deletedAt: number | null;
}

/** A record as returned by the server (adds the per-user monotonic sequence). */
export interface RemoteRecord extends SyncRecord {
  serverSeq: number;
}

/** Pending local change. Only the key + the version it was queued at; the payload is read from `records` at push time,
 *  so ten edits to one record coalesce into one entry and one push. */
export interface OutboxEntry {
  collection: string;
  id: string;
  updatedAt: number;
}

export interface PushResult {
  applied: number;
  ignored: number;
  serverSeq: number;
}

export interface PullResult {
  records: RemoteRecord[];
  serverSeq: number;
  hasMore: boolean;
}

export interface Transport {
  push(changes: SyncRecord[]): Promise<PushResult>;
  pull(since: number): Promise<PullResult>;
}

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  /** Number of records waiting to be pushed. */
  pending: number;
  lastSyncedAt: number | null;
  error: string | null;
}

/** What a feature sees: its own fields plus the sync metadata. */
export type Entity<T extends object> = T & { id: string; updatedAt: number; deletedAt: number | null };

export class LocalStoreError extends Error {
  constructor(
    message: string,
    readonly code: 'quota' | 'unavailable' | 'unknown',
  ) {
    super(message);
    this.name = 'LocalStoreError';
  }
}
