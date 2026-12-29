export type SourceType = 'note' | 'journal' | 'study' | 'goal';

export const SOURCE_LABEL: Record<SourceType, string> = {
  note: 'Note',
  journal: 'Journal',
  study: 'Study',
  goal: 'Goal',
};

/** One user record flattened to text, before chunking. */
export interface SourceRecord {
  source: SourceType;
  recordId: string;
  title: string;
  text: string;
}

export interface Chunk {
  /** `${source}:${recordId}:${index}`: stable, so an unchanged record keeps its ids. */
  id: string;
  source: SourceType;
  recordId: string;
  index: number;
  title: string;
  text: string;
}

export interface StoredChunk extends Chunk {
  vector: Float32Array;
}

export interface ScoredChunk {
  chunk: StoredChunk;
  score: number;
}

export interface RecordEntry {
  /** `${source}:${recordId}` */
  key: string;
  hash: string;
  model: string;
  chunkCount: number;
  updatedAt: number;
}

export interface IndexMeta {
  model: string | null;
  dim: number | null;
  lastIndexedAt: number | null;
}

export type EmbedKind = 'document' | 'query';

/** Turns text into unit-length vectors. Today: the backend `/rag/embed` API. Later: an on-device model. */
export interface Embedder {
  readonly id: string;
  embed(texts: string[], kind: EmbedKind, signal?: AbortSignal): Promise<{ vectors: number[][]; model: string }>;
}

/** Where chunks and their vectors live. Today: IndexedDB (or memory). Later: a native vector index. */
export interface VectorStore {
  readonly kind: 'indexeddb' | 'memory';
  getMeta(): Promise<IndexMeta>;
  setMeta(patch: Partial<IndexMeta>): Promise<void>;
  getRecords(): Promise<Map<string, RecordEntry>>;
  /** Atomically replaces every chunk of the record, then stores its hash entry. */
  putRecord(entry: RecordEntry, chunks: StoredChunk[]): Promise<void>;
  deleteRecord(key: string): Promise<void>;
  allChunks(): Promise<StoredChunk[]>;
  /** Top-k by cosine similarity (vectors are unit length). */
  search(query: Float32Array | number[], k: number, minScore: number): Promise<ScoredChunk[]>;
  count(): Promise<number>;
  clear(): Promise<void>;
  /** Clears and removes the underlying database. */
  destroy(): Promise<void>;
}

export const recordKey = (source: SourceType, recordId: string) => `${source}:${recordId}`;
