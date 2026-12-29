import { decideRemote } from './merge';
import { LocalStoreError, type OutboxEntry, type SyncRecord } from './types';

/**
 * Storage contract for the offline layer. IndexedDB implements it today; a SQLite (tauri-plugin-sql) implementation
 * can replace it later without touching the sync engine or collections. Every method that mutates more than one
 * table must be atomic.
 */
export interface LocalStore {
  readonly kind: 'indexeddb' | 'memory';
  getRecord(collection: string, id: string): Promise<SyncRecord | undefined>;
  /** All records of a collection INCLUDING tombstones (callers filter). */
  listRecords(collection: string): Promise<SyncRecord[]>;
  /** Atomically writes records and queues them in the outbox. Re-queueing a record replaces its outbox entry (coalescing). */
  commitLocal(records: SyncRecord[]): Promise<void>;
  /** Atomically merges server records using the LWW rules in merge.ts. Returns the records that were applied. */
  applyRemote(records: SyncRecord[]): Promise<SyncRecord[]>;
  getOutbox(): Promise<OutboxEntry[]>;
  /** Removes outbox entries that were pushed, unless the record was edited again since (entry.updatedAt is newer). */
  ackOutbox(sent: OutboxEntry[]): Promise<void>;
  countOutbox(): Promise<number>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta<T>(key: string, value: T): Promise<void>;
  close(): void;
}

const key = (collection: string, id: string) => `${collection}\u0000${id}`;

// ---------------------------------------------------------------- in-memory (tests, and fallback when IndexedDB is unavailable)

export class MemoryStore implements LocalStore {
  readonly kind = 'memory' as const;
  private records = new Map<string, SyncRecord>();
  private outbox = new Map<string, OutboxEntry>();
  private meta = new Map<string, unknown>();

  async getRecord(collection: string, id: string) {
    const r = this.records.get(key(collection, id));
    return r && structuredCloneSafe(r);
  }
  async listRecords(collection: string) {
    return [...this.records.values()].filter((r) => r.collection === collection).map(structuredCloneSafe);
  }
  async commitLocal(records: SyncRecord[]) {
    for (const r of records) {
      this.records.set(key(r.collection, r.id), structuredCloneSafe(r));
      this.outbox.set(key(r.collection, r.id), { collection: r.collection, id: r.id, updatedAt: r.updatedAt });
    }
  }
  async applyRemote(records: SyncRecord[]) {
    const applied: SyncRecord[] = [];
    for (const remote of records) {
      const k = key(remote.collection, remote.id);
      const decision = decideRemote(this.records.get(k), this.outbox.get(k), remote);
      if (!decision.apply) continue;
      this.records.set(k, structuredCloneSafe(remote));
      if (decision.dropOutbox) this.outbox.delete(k);
      applied.push(remote);
    }
    return applied;
  }
  async getOutbox() {
    return [...this.outbox.values()].map((e) => ({ ...e }));
  }
  async ackOutbox(sent: OutboxEntry[]) {
    for (const s of sent) {
      const k = key(s.collection, s.id);
      const cur = this.outbox.get(k);
      if (cur && cur.updatedAt <= s.updatedAt) this.outbox.delete(k);
    }
  }
  async countOutbox() {
    return this.outbox.size;
  }
  async getMeta<T>(k: string) {
    return this.meta.get(k) as T | undefined;
  }
  async setMeta<T>(k: string, value: T) {
    this.meta.set(k, value);
  }
  close() {}
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

// ---------------------------------------------------------------- IndexedDB

const DB_VERSION = 1;

function wrapError(err: unknown): Error {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') return new LocalStoreError('Device storage is full. Free up some space and try again.', 'quota');
  return err instanceof Error ? err : new LocalStoreError('Local storage failed', 'unknown');
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export class IndexedDbStore implements LocalStore {
  readonly kind = 'indexeddb' as const;
  private constructor(private readonly db: IDBDatabase) {}

  static open(name: string): Promise<IndexedDbStore> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(name, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        const records = db.createObjectStore('records', { keyPath: ['collection', 'id'] });
        records.createIndex('by_collection', 'collection');
        db.createObjectStore('outbox', { keyPath: ['collection', 'id'] });
        db.createObjectStore('meta', { keyPath: 'key' });
      };
      open.onsuccess = () => resolve(new IndexedDbStore(open.result));
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
  }

  private async run<T>(stores: string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    try {
      const tx = this.db.transaction(stores, mode);
      const finished = done(tx);
      let result: T;
      try {
        result = await fn(tx);
      } catch (err) {
        try {
          tx.abort();
        } catch {
          // already finished
        }
        await finished.catch(() => undefined);
        throw err;
      }
      await finished;
      return result;
    } catch (err) {
      throw wrapError(err);
    }
  }

  getRecord(collection: string, id: string) {
    return this.run(['records'], 'readonly', (tx) => req<SyncRecord | undefined>(tx.objectStore('records').get([collection, id])));
  }
  listRecords(collection: string) {
    return this.run(['records'], 'readonly', (tx) => req<SyncRecord[]>(tx.objectStore('records').index('by_collection').getAll(collection)));
  }
  commitLocal(records: SyncRecord[]) {
    return this.run(['records', 'outbox'], 'readwrite', async (tx) => {
      const rs = tx.objectStore('records');
      const ob = tx.objectStore('outbox');
      for (const r of records) {
        rs.put(r);
        ob.put({ collection: r.collection, id: r.id, updatedAt: r.updatedAt } satisfies OutboxEntry);
      }
    });
  }
  applyRemote(records: SyncRecord[]) {
    return this.run(['records', 'outbox'], 'readwrite', async (tx) => {
      const rs = tx.objectStore('records');
      const ob = tx.objectStore('outbox');
      const applied: SyncRecord[] = [];
      for (const remote of records) {
        const k = [remote.collection, remote.id];
        const [local, pending] = await Promise.all([req<SyncRecord | undefined>(rs.get(k)), req<OutboxEntry | undefined>(ob.get(k))]);
        const decision = decideRemote(local, pending, remote);
        if (!decision.apply) continue;
        rs.put(remote);
        if (decision.dropOutbox) ob.delete(k);
        applied.push(remote);
      }
      return applied;
    });
  }
  getOutbox() {
    return this.run(['outbox'], 'readonly', (tx) => req<OutboxEntry[]>(tx.objectStore('outbox').getAll()));
  }
  ackOutbox(sent: OutboxEntry[]) {
    return this.run(['outbox'], 'readwrite', async (tx) => {
      const ob = tx.objectStore('outbox');
      for (const s of sent) {
        const cur = await req<OutboxEntry | undefined>(ob.get([s.collection, s.id]));
        if (cur && cur.updatedAt <= s.updatedAt) ob.delete([s.collection, s.id]);
      }
    });
  }
  countOutbox() {
    return this.run(['outbox'], 'readonly', (tx) => req<number>(tx.objectStore('outbox').count()));
  }
  getMeta<T>(k: string) {
    return this.run(['meta'], 'readonly', async (tx) => (await req<{ key: string; value: T } | undefined>(tx.objectStore('meta').get(k)))?.value);
  }
  setMeta<T>(k: string, value: T) {
    return this.run(['meta'], 'readwrite', async (tx) => {
      tx.objectStore('meta').put({ key: k, value });
    });
  }
  close() {
    this.db.close();
  }
}

/** One database per user so accounts on the same device never see each other's data. Falls back to memory if IndexedDB is unusable. */
export async function openLocalStore(userId: string): Promise<LocalStore> {
  const name = `dayflow-${userId}`;
  if (typeof indexedDB === 'undefined') {
    console.warn('[offline] IndexedDB is unavailable; data will only be kept in memory for this session.');
    return new MemoryStore();
  }
  try {
    return await IndexedDbStore.open(name);
  } catch (err) {
    console.warn('[offline] Could not open IndexedDB; falling back to in-memory storage.', err);
    return new MemoryStore();
  }
}
