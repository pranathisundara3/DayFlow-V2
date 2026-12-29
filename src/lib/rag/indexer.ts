import { ApiError } from '@/lib/api-client';
import { chunkRecord, embedInput, recordHash } from './chunker';
import { defaultEmbedder } from './embedder';
import { gatherSources } from './sources';
import { openVectorStore } from './vector-store';
import type { Chunk, Embedder, RecordEntry, SourceRecord, StoredChunk, VectorStore } from './types';
import { recordKey } from './types';

export const EMBED_BATCH = 32;
const MAX_RETRIES = 4;

export interface IndexProgress {
  phase: 'fetching' | 'embedding' | 'done';
  /** Chunks embedded so far in this run / chunks that need embedding in this run. */
  done: number;
  total: number;
  /** Rough seconds remaining, once enough batches have completed. */
  etaSeconds: number | null;
}

export interface SyncResult {
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  embeddedChunks: number;
  failedSources: string[];
}

export class OfflineError extends Error {
  constructor() {
    super('You are offline. The index will update when you reconnect.');
    this.name = 'OfflineError';
  }
}

class ModelChanged extends Error {}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });

const isRetryable = (e: unknown) =>
  e instanceof ApiError ? e.status === 429 || e.status >= 500 : !(e instanceof DOMException && e.name === 'AbortError');

/** Embeds one batch, retrying rate limits, 5xx and network errors with exponential backoff. 4xx other than 429 fail fast. */
export async function embedWithRetry(embedder: Embedder, texts: string[], signal?: AbortSignal, baseDelayMs = 1500) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await embedder.embed(texts, 'document', signal);
    } catch (e) {
      if (attempt >= MAX_RETRIES || !isRetryable(e)) throw e;
      await sleep(baseDelayMs * 2 ** attempt + Math.random() * 300, signal);
    }
  }
}

type Listener = (p: IndexProgress) => void;
const listeners = new Set<Listener>();
let current: Promise<SyncResult> | null = null;
let lastProgress: IndexProgress | null = null;

export function isIndexing(): boolean {
  return current !== null;
}
export function getLastProgress(): IndexProgress | null {
  return current ? lastProgress : null;
}
/** Subscribes to progress of the running (or next) sync. Returns an unsubscribe function. */
export function subscribeProgress(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(p: IndexProgress) {
  lastProgress = p;
  listeners.forEach((l) => l(p));
}

interface Plan {
  toIndex: { rec: SourceRecord; hash: string; chunks: Chunk[]; isNew: boolean }[];
  toDelete: string[];
  unchanged: number;
}

/** Pure diff: which records are new/changed (by content hash and model) and which were removed. */
export function planSync(
  records: SourceRecord[],
  existing: Map<string, RecordEntry>,
  failed: string[],
  model: string | null,
): Plan {
  const seen = new Set<string>();
  const plan: Plan = { toIndex: [], toDelete: [], unchanged: 0 };
  for (const rec of records) {
    const key = recordKey(rec.source, rec.recordId);
    seen.add(key);
    const hash = recordHash(rec);
    const prev = existing.get(key);
    if (prev && prev.hash === hash && (!model || prev.model === model)) {
      plan.unchanged++;
      continue;
    }
    const chunks = chunkRecord(rec);
    if (chunks.length === 0) {
      if (prev) plan.toDelete.push(key);
      continue;
    }
    plan.toIndex.push({ rec, hash, chunks, isNew: !prev });
  }
  for (const key of existing.keys()) {
    const source = key.slice(0, key.indexOf(':'));
    // Records of a source that failed to load are kept: absence of data is not deletion.
    if (!seen.has(key) && !failed.includes(source)) plan.toDelete.push(key);
  }
  return plan;
}

async function runSync(uid: string, embedder: Embedder, signal?: AbortSignal, attempt = 0): Promise<SyncResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OfflineError();
  const store: VectorStore = await openVectorStore(uid);
  emit({ phase: 'fetching', done: 0, total: 0, etaSeconds: null });

  const { records, failed } = await gatherSources(signal);
  const meta = await store.getMeta();
  const existing = await store.getRecords();
  const plan = planSync(records, existing, failed, meta.model);

  for (const key of plan.toDelete) await store.deleteRecord(key);

  const pending = plan.toIndex;
  const total = pending.reduce((n, p) => n + p.chunks.length, 0);
  const result: SyncResult = {
    added: pending.filter((p) => p.isNew).length,
    updated: pending.filter((p) => !p.isNew).length,
    removed: plan.toDelete.length,
    unchanged: plan.unchanged,
    embeddedChunks: total,
    failedSources: failed,
  };
  emit({ phase: 'embedding', done: 0, total, etaSeconds: null });

  // Flatten to a chunk queue; commit a record once every one of its chunks has a vector, so an
  // interruption never leaves a half-indexed record and the next run resumes where this one stopped.
  const queue = pending.flatMap((p, i) => p.chunks.map((c) => ({ c, i })));
  const vectors = new Map<string, Float32Array>();
  const remaining = pending.map((p) => p.chunks.length);
  const startedAt = Date.now();
  let done = 0;
  let model = meta.model;

  for (let off = 0; off < queue.length; off += EMBED_BATCH) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const batch = queue.slice(off, off + EMBED_BATCH);
    const res = await embedWithRetry(embedder, batch.map((b) => embedInput(b.c)), signal);
    if (res.vectors.length !== batch.length) throw new Error('Embedding response did not match the request.');
    if (model && res.model !== model && existing.size > 0 && attempt === 0) {
      // The server switched embedding models: old vectors are incomparable, so rebuild from scratch.
      await store.clear();
      await store.setMeta({ model: res.model, dim: res.vectors[0]?.length ?? null });
      throw new ModelChanged();
    }
    model = res.model;
    const touched = new Set<number>();
    batch.forEach((b, j) => {
      vectors.set(b.c.id, Float32Array.from(res.vectors[j]));
      remaining[b.i]--;
      touched.add(b.i);
    });
    for (const i of touched) {
      if (remaining[i] > 0) continue;
      const p = pending[i];
      const key = recordKey(p.rec.source, p.rec.recordId);
      const stored: StoredChunk[] = p.chunks.map((c) => ({ ...c, vector: vectors.get(c.id)! }));
      p.chunks.forEach((c) => vectors.delete(c.id));
      await store.putRecord({ key, hash: p.hash, model: res.model, chunkCount: stored.length, updatedAt: Date.now() }, stored);
    }
    done += batch.length;
    const elapsed = (Date.now() - startedAt) / 1000;
    emit({ phase: 'embedding', done, total, etaSeconds: done > 0 && done < total ? Math.ceil((elapsed / done) * (total - done)) : null });
    await store.setMeta({ model: res.model, dim: res.vectors[0]?.length ?? null });
  }

  await store.setMeta({ lastIndexedAt: Date.now() });
  emit({ phase: 'done', done: total, total, etaSeconds: 0 });
  return result;
}

/**
 * Incrementally brings the on-device index up to date. Only one run happens at a time: a second call
 * while one is running returns the same promise. Safe to call on every visit; unchanged records are skipped.
 */
export function syncIndex(uid: string, opts: { embedder?: Embedder; signal?: AbortSignal } = {}): Promise<SyncResult> {
  if (current) return current;
  const embedder = opts.embedder ?? defaultEmbedder;
  const run = (async () => {
    try {
      try {
        return await runSync(uid, embedder, opts.signal);
      } catch (e) {
        if (e instanceof ModelChanged) return await runSync(uid, embedder, opts.signal, 1);
        throw e;
      }
    } finally {
      current = null;
      lastProgress = null;
    }
  })();
  current = run;
  return run;
}

export interface IndexStatus {
  chunks: number;
  records: number;
  lastIndexedAt: number | null;
  model: string | null;
  persistent: boolean;
}

export async function getIndexStatus(uid: string): Promise<IndexStatus> {
  const store = await openVectorStore(uid);
  const [chunks, records, meta] = await Promise.all([store.count(), store.getRecords(), store.getMeta()]);
  return { chunks, records: records.size, lastIndexedAt: meta.lastIndexedAt, model: meta.model, persistent: store.kind === 'indexeddb' };
}
