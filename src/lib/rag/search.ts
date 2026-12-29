import { keywordSearch } from './keyword';
import { normalize } from './vector-math';
import { defaultEmbedder } from './embedder';
import { openVectorStore } from './vector-store';
import type { Embedder, StoredChunk } from './types';

export interface SearchHit {
  chunk: Omit<StoredChunk, 'vector'>;
  /** Final ranking score (vector similarity plus keyword boost); keyword-only results use the BM25 score. */
  score: number;
  /** Cosine similarity, or null for keyword-only results. */
  similarity: number | null;
}

export interface SearchOptions {
  k?: number;
  minScore?: number;
  embedder?: Embedder;
  signal?: AbortSignal;
  /** Skip embedding and search by keywords only (used when offline). */
  keywordOnly?: boolean;
}

export const DEFAULT_K = 6;
export const MIN_SIMILARITY = 0.45;
/** Weight of the normalised keyword score added to cosine similarity so exact words still win. */
export const KEYWORD_BOOST = 0.2;

const strip = (c: StoredChunk): SearchHit['chunk'] => {
  const { vector: _vector, ...rest } = c;
  void _vector;
  return rest;
};

/** Keeps the best chunk of each record. Input must be sorted best first. */
export function dedupeByRecord<T extends { chunk: { source: string; recordId: string } }>(hits: T[]): T[] {
  const seen = new Set<string>();
  return hits.filter((h) => {
    const key = `${h.chunk.source}:${h.chunk.recordId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export async function keywordOnlySearch(uid: string, query: string, k = DEFAULT_K): Promise<SearchHit[]> {
  const store = await openVectorStore(uid);
  const chunks = await store.allChunks();
  const hits = keywordSearch(chunks, query, k * 4).map((h) => ({ chunk: strip(h.chunk), score: h.score, similarity: null }));
  return dedupeByRecord(hits).slice(0, k);
}

/** Hybrid search: embed the query, rank by cosine similarity, boost chunks that contain the query words. */
export async function searchNotes(uid: string, query: string, opts: SearchOptions = {}): Promise<{ hits: SearchHit[]; mode: 'semantic' | 'keyword' }> {
  const k = opts.k ?? DEFAULT_K;
  if (opts.keywordOnly || isOffline()) return { hits: await keywordOnlySearch(uid, query, k), mode: 'keyword' };

  const embedder = opts.embedder ?? defaultEmbedder;
  const res = await embedder.embed([query], 'query', opts.signal);
  const qv = normalize(res.vectors[0]);
  const store = await openVectorStore(uid);
  const minScore = opts.minScore ?? MIN_SIMILARITY;

  const semantic = await store.search(qv, k * 6, 0);
  const all = await store.allChunks();
  const kw = keywordSearch(all, query, k * 6);
  const kwMax = kw[0]?.score || 1;
  const kwNorm = new Map(kw.map((h) => [h.chunk.id, h.score / kwMax]));

  const merged = new Map<string, { chunk: StoredChunk; sim: number | null; kw: number }>();
  for (const s of semantic) merged.set(s.chunk.id, { chunk: s.chunk, sim: s.score, kw: kwNorm.get(s.chunk.id) ?? 0 });
  for (const h of kw) {
    if (!merged.has(h.chunk.id)) {
      const sim = h.chunk.vector.length === qv.length ? dotSafe(h.chunk.vector, qv) : null;
      merged.set(h.chunk.id, { chunk: h.chunk, sim, kw: h.score / kwMax });
    }
  }
  const ranked = [...merged.values()]
    // Relevant if semantically close enough, or a strong keyword match (e.g. a name or code the embedding misses).
    .filter((m) => (m.sim ?? 0) >= minScore || m.kw >= 0.5)
    .map((m) => ({ chunk: strip(m.chunk), score: (m.sim ?? 0) + KEYWORD_BOOST * m.kw, similarity: m.sim }))
    .sort((a, b) => b.score - a.score);
  return { hits: dedupeByRecord(ranked).slice(0, k), mode: 'semantic' };
}

function dotSafe(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
