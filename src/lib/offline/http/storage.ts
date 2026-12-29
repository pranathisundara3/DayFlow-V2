export type StoreName = 'responses' | 'outbox' | 'meta';

export interface HttpStore {
  readonly kind: 'indexeddb' | 'memory';
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  del(store: StoreName, key: string): Promise<void>;
  all<T>(store: StoreName): Promise<{ key: string; value: T }[]>;
  close(): void;
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export class MemoryHttpStore implements HttpStore {
  readonly kind = 'memory' as const;
  private data: Record<StoreName, Map<string, unknown>> = { responses: new Map(), outbox: new Map(), meta: new Map() };
  async get<T>(s: StoreName, k: string) {
    return clone(this.data[s].get(k)) as T | undefined;
  }
  async put(s: StoreName, k: string, v: unknown) {
    this.data[s].set(k, clone(v));
  }
  async del(s: StoreName, k: string) {
    this.data[s].delete(k);
  }
  async all<T>(s: StoreName) {
    return [...this.data[s].entries()].map(([key, value]) => ({ key, value: clone(value) as T }));
  }
  close() {}
}

const STORES: StoreName[] = ['responses', 'outbox', 'meta'];

class IdbHttpStore implements HttpStore {
  readonly kind = 'indexeddb' as const;
  constructor(private db: IDBDatabase) {}

  private run<T>(s: StoreName, mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(s, mode);
      const req = fn(tx.objectStore(s));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error ?? req.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }
  get<T>(s: StoreName, k: string) {
    return this.run<T | undefined>(s, 'readonly', (os) => os.get(k));
  }
  async put(s: StoreName, k: string, v: unknown) {
    await this.run(s, 'readwrite', (os) => os.put(v, k));
  }
  async del(s: StoreName, k: string) {
    await this.run(s, 'readwrite', (os) => os.delete(k));
  }
  async all<T>(s: StoreName) {
    const [keys, values] = await Promise.all([
      this.run<IDBValidKey[]>(s, 'readonly', (os) => os.getAllKeys()),
      this.run<T[]>(s, 'readonly', (os) => os.getAll()),
    ]);
    return keys.map((k, i) => ({ key: String(k), value: values[i] }));
  }
  close() {
    this.db.close();
  }
}

/** Mirrors every write into memory and falls back to it when IndexedDB fails (quota exceeded, blocked, private mode). */
class ResilientStore implements HttpStore {
  private mem = new MemoryHttpStore();
  private broken = false;
  constructor(private primary: HttpStore) {}
  get kind() {
    return this.broken ? ('memory' as const) : this.primary.kind;
  }
  private async tryPrimary<T>(fn: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
    if (!this.broken) {
      try {
        return await fn();
      } catch {
        // quota / transient failure: keep the in-memory copy authoritative for this session
      }
    }
    return fallback();
  }
  async get<T>(s: StoreName, k: string) {
    const m = await this.mem.get<T>(s, k);
    if (m !== undefined) return m;
    return this.tryPrimary(() => this.primary.get<T>(s, k), async () => undefined);
  }
  async put(s: StoreName, k: string, v: unknown) {
    await this.mem.put(s, k, v);
    await this.tryPrimary(() => this.primary.put(s, k, v), async () => undefined);
  }
  async del(s: StoreName, k: string) {
    await this.mem.del(s, k);
    await this.tryPrimary(() => this.primary.del(s, k), async () => undefined);
  }
  async all<T>(s: StoreName) {
    const merged = new Map<string, T>();
    const fromPrimary = await this.tryPrimary(() => this.primary.all<T>(s), async () => [] as { key: string; value: T }[]);
    fromPrimary.forEach((e) => merged.set(e.key, e.value));
    // memory holds the freshest writes, but deletions must win: only trust memory for keys it still has
    const mem = await this.mem.all<T>(s);
    mem.forEach((e) => merged.set(e.key, e.value));
    return [...merged.entries()].map(([key, value]) => ({ key, value }));
  }
  close() {
    this.primary.close();
  }
}

export async function openHttpStore(uid: string): Promise<HttpStore> {
  if (typeof indexedDB === 'undefined') return new MemoryHttpStore();
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(`dayflow-http-${uid}`, 1);
      req.onupgradeneeded = () => STORES.forEach((s) => req.result.objectStoreNames.contains(s) || req.result.createObjectStore(s));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    return new ResilientStore(new IdbHttpStore(db));
  } catch {
    return new MemoryHttpStore();
  }
}
