import { cosineTopK } from './vector-math';
import type { IndexMeta, RecordEntry, ScoredChunk, StoredChunk, VectorStore } from './types';

const EMPTY_META: IndexMeta = { model: null, dim: null, lastIndexedAt: null };

/** In-memory store. Also the search engine behind the IndexedDB store, and the fallback when IndexedDB is unavailable. */
export class MemoryVectorStore implements VectorStore {
  readonly kind: 'indexeddb' | 'memory' = 'memory';
  protected meta: IndexMeta = { ...EMPTY_META };
  protected records = new Map<string, RecordEntry>();
  protected chunks = new Map<string, StoredChunk>();
  /** record key -> chunk ids */
  protected byRecord = new Map<string, string[]>();

  async getMeta() {
    return { ...this.meta };
  }
  async setMeta(patch: Partial<IndexMeta>) {
    this.meta = { ...this.meta, ...patch };
  }
  async getRecords() {
    return new Map(this.records);
  }
  async putRecord(entry: RecordEntry, chunks: StoredChunk[]) {
    this.removeChunks(entry.key);
    for (const c of chunks) this.chunks.set(c.id, c);
    this.byRecord.set(entry.key, chunks.map((c) => c.id));
    this.records.set(entry.key, entry);
  }
  async deleteRecord(key: string) {
    this.removeChunks(key);
    this.records.delete(key);
  }
  private removeChunks(key: string) {
    for (const id of this.byRecord.get(key) ?? []) this.chunks.delete(id);
    this.byRecord.delete(key);
  }
  async allChunks() {
    return [...this.chunks.values()];
  }
  async search(query: Float32Array | number[], k: number, minScore: number): Promise<ScoredChunk[]> {
    return cosineTopK([...this.chunks.values()], query, k, minScore);
  }
  async count() {
    return this.chunks.size;
  }
  async clear() {
    this.meta = { ...EMPTY_META };
    this.records.clear();
    this.chunks.clear();
    this.byRecord.clear();
  }
  async destroy() {
    await this.clear();
  }
}

const STORES = { chunks: 'chunks', records: 'records', meta: 'meta' } as const;

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** IndexedDB persistence with the working set mirrored in memory for fast pure-JS search. Everything stays on the device. */
export class IdbVectorStore extends MemoryVectorStore {
  readonly kind = 'indexeddb' as const;

  private constructor(private db: IDBDatabase, private readonly name: string) {
    super();
  }

  static async open(name: string): Promise<IdbVectorStore> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        const chunks = d.createObjectStore(STORES.chunks, { keyPath: 'id' });
        chunks.createIndex('recordKey', 'recordKey');
        d.createObjectStore(STORES.records, { keyPath: 'key' });
        d.createObjectStore(STORES.meta, { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('IndexedDB is blocked'));
    });
    const store = new IdbVectorStore(db, name);
    await store.hydrate();
    return store;
  }

  private async hydrate() {
    const tx = this.db.transaction([STORES.chunks, STORES.records, STORES.meta], 'readonly');
    const [chunks, records, metas] = await Promise.all([
      reqToPromise(tx.objectStore(STORES.chunks).getAll() as IDBRequest<(StoredChunk & { recordKey: string })[]>),
      reqToPromise(tx.objectStore(STORES.records).getAll() as IDBRequest<RecordEntry[]>),
      reqToPromise(tx.objectStore(STORES.meta).getAll() as IDBRequest<{ key: string; value: IndexMeta }[]>),
    ]);
    const entries = new Map(records.map((r) => [r.key, r]));
    for (const c of chunks) {
      // Vectors may come back as plain arrays on some engines; keep them as Float32Array.
      const vector = c.vector instanceof Float32Array ? c.vector : new Float32Array(c.vector as ArrayLike<number>);
      const rk = c.recordKey ?? `${c.source}:${c.recordId}`;
      // Chunks whose record entry is missing belong to an interrupted write; ignore them.
      if (!entries.has(rk)) continue;
      this.chunks.set(c.id, { ...c, vector });
      const ids = this.byRecord.get(rk) ?? [];
      ids.push(c.id);
      this.byRecord.set(rk, ids);
    }
    this.records = entries;
    const meta = metas.find((m) => m.key === 'meta');
    if (meta) this.meta = { ...EMPTY_META, ...meta.value };
  }

  async setMeta(patch: Partial<IndexMeta>) {
    await super.setMeta(patch);
    const tx = this.db.transaction(STORES.meta, 'readwrite');
    tx.objectStore(STORES.meta).put({ key: 'meta', value: this.meta });
    await txDone(tx);
  }

  async putRecord(entry: RecordEntry, chunks: StoredChunk[]) {
    const tx = this.db.transaction([STORES.chunks, STORES.records], 'readwrite');
    const cs = tx.objectStore(STORES.chunks);
    const idx = cs.index('recordKey');
    // Delete the old chunks (an edited record may now have fewer), then write the new ones, all in one transaction.
    const oldKeys = await reqToPromise(idx.getAllKeys(entry.key));
    for (const k of oldKeys) cs.delete(k);
    for (const c of chunks) cs.put({ ...c, recordKey: entry.key });
    tx.objectStore(STORES.records).put(entry);
    await txDone(tx);
    await super.putRecord(entry, chunks);
  }

  async deleteRecord(key: string) {
    const tx = this.db.transaction([STORES.chunks, STORES.records], 'readwrite');
    const cs = tx.objectStore(STORES.chunks);
    for (const k of await reqToPromise(cs.index('recordKey').getAllKeys(key))) cs.delete(k);
    tx.objectStore(STORES.records).delete(key);
    await txDone(tx);
    await super.deleteRecord(key);
  }

  async clear() {
    const tx = this.db.transaction([STORES.chunks, STORES.records, STORES.meta], 'readwrite');
    for (const s of Object.values(STORES)) tx.objectStore(s).clear();
    await txDone(tx);
    await super.clear();
  }

  async destroy() {
    await super.clear();
    this.db.close();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(this.name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }
}

const open = new Map<string, Promise<VectorStore>>();

export const ragDbName = (uid: string) => `dayflow-rag-${uid}`;

/** One shared store per user. Falls back to memory if IndexedDB is missing or fails (private mode, quota). */
export function openVectorStore(uid: string): Promise<VectorStore> {
  let p = open.get(uid);
  if (!p) {
    p = (async () => {
      try {
        if (typeof indexedDB === 'undefined') throw new Error('no indexedDB');
        return await IdbVectorStore.open(ragDbName(uid));
      } catch {
        return new MemoryVectorStore();
      }
    })();
    open.set(uid, p);
  }
  return p;
}

/** Wipes the on-device index for this user and forgets the cached handle. */
export async function wipeVectorStore(uid: string): Promise<void> {
  const p = open.get(uid);
  open.delete(uid);
  if (p) await (await p).destroy();
  else if (typeof indexedDB !== 'undefined') {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(ragDbName(uid));
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
}
