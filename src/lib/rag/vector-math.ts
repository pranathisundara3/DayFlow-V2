import type { ScoredChunk, StoredChunk } from './types';

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

export function normalize(v: ArrayLike<number>): Float32Array {
  const out = new Float32Array(v.length);
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const norm = Math.sqrt(sum) || 1;
  for (let i = 0; i < v.length; i++) out[i] = v[i] / norm;
  return out;
}

/** Cosine top-k. Vectors are unit length, so cosine equals the dot product. Chunks of another dimension are skipped. */
export function cosineTopK(chunks: StoredChunk[], query: ArrayLike<number>, k: number, minScore: number): ScoredChunk[] {
  const hits: ScoredChunk[] = [];
  for (const chunk of chunks) {
    if (chunk.vector.length !== query.length) continue;
    const score = dot(chunk.vector, query);
    if (score >= minScore) hits.push({ chunk, score });
  }
  hits.sort((a, b) => b.score - a.score || (a.chunk.id < b.chunk.id ? -1 : 1));
  return hits.slice(0, k);
}
