/**
 * "Ask my notes": retrieval-augmented answers over the user's own text.
 *
 * Flow
 *   1. indexer.ts reads notes, journal, study topic notes and goals, splits them into chunks,
 *      embeds new/changed chunks through the backend `/rag/embed` API, and keeps the vectors in an
 *      on-device IndexedDB database (`dayflow-rag-<uid>`). Search runs on the device, in plain JS.
 *   2. search.ts embeds the question, ranks stored chunks by cosine similarity plus a keyword boost,
 *      and keeps the best chunk of each record.
 *   3. This file sends only those few passages (not the whole notebook) with the question to
 *      `/rag/ask`; the model answers only from them and cites them as [n].
 *   Offline (or if the embeddings call fails), step 2 falls back to keyword search over the stored
 *      text and the matching passages are shown without an AI answer.
 *
 * Planned: replace the `Embedder` implementation (embedder.ts) with a small on-device embedding model
 * (e.g. via the Tauri/Rust side) and, later, the answer step with a small local LLM. `Embedder` and
 * `VectorStore` (types.ts) are the only seams, so the rest of the pipeline does not change and notes
 * would no longer leave the device at all. Vectors from different models are not comparable, so the
 * index rebuilds itself when the stored model name changes.
 */
import { ApiError, apiFetch } from '@/lib/api-client';
import { isOffline, keywordOnlySearch, searchNotes, type SearchHit, type SearchOptions } from './search';

export interface AskResult {
  /** 'ai': model answer from passages. 'keyword': matching passages only (offline or embeddings unavailable). */
  mode: 'ai' | 'keyword';
  answer: string | null;
  sources: SearchHit[];
  /** Chunk ids the answer cites. */
  used: string[];
  /** Why no AI answer is shown, when mode is 'keyword' or the answer step failed. */
  notice: string | null;
  /** Set when the answer step failed with a user-visible reason. */
  error: { status: number; message: string } | null;
}

const MAX_PASSAGE = 1500;

export async function askNotes(uid: string, question: string, opts: SearchOptions = {}): Promise<AskResult> {
  const q = question.trim().slice(0, 500);
  let hits: SearchHit[];
  let notice: string | null = null;

  if (isOffline()) {
    hits = await keywordOnlySearch(uid, q);
    return { mode: 'keyword', answer: null, sources: hits, used: [], notice: 'You are offline, so these are keyword matches from your notes with no AI answer.', error: null };
  }
  try {
    hits = (await searchNotes(uid, q, opts)).hits;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    if (e instanceof ApiError && (e.status === 503 || e.status === 429)) {
      // Not configured / busy: still useful to show keyword matches.
      hits = await keywordOnlySearch(uid, q);
      notice = e.status === 429 ? 'Search is rate limited right now, so these are keyword matches.' : 'Embeddings are not configured, so these are keyword matches.';
      return { mode: 'keyword', answer: null, sources: hits, used: [], notice, error: { status: e.status, message: e.message } };
    }
    if (e instanceof ApiError) throw e;
    // Network failure: fall back to keywords.
    hits = await keywordOnlySearch(uid, q);
    return { mode: 'keyword', answer: null, sources: hits, used: [], notice: 'Could not reach the server, so these are keyword matches with no AI answer.', error: null };
  }

  if (hits.length === 0) {
    return { mode: 'ai', answer: "I couldn't find anything in your notes about that.", sources: [], used: [], notice: null, error: null };
  }

  try {
    const res = await apiFetch<{ answer: string; used: string[] }>('/rag/ask', {
      method: 'POST',
      signal: opts.signal,
      body: JSON.stringify({
        question: q,
        passages: hits.map((h) => ({ id: h.chunk.id, title: h.chunk.title.slice(0, 200), text: h.chunk.text.slice(0, MAX_PASSAGE) })),
      }),
    });
    return { mode: 'ai', answer: res.answer, sources: hits, used: res.used, notice: null, error: null };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    const status = e instanceof ApiError ? e.status : 0;
    const message = e instanceof Error ? e.message : 'The AI could not answer.';
    return { mode: 'keyword', answer: null, sources: hits, used: [], notice: 'The AI answer is unavailable, but these are the best matches from your notes.', error: { status, message } };
  }
}
