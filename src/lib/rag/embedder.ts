import { apiFetch } from '@/lib/api-client';
import type { EmbedKind, Embedder } from './types';

/** Server-side embeddings (Gemini via the DayFlow backend). Swap for an on-device model by implementing `Embedder`. */
export class ApiEmbedder implements Embedder {
  readonly id = 'api';

  async embed(texts: string[], kind: EmbedKind, signal?: AbortSignal) {
    const res = await apiFetch<{ vectors: number[][]; model: string; dim: number }>('/rag/embed', {
      method: 'POST',
      body: JSON.stringify({ texts, kind }),
      signal,
    });
    return { vectors: res.vectors, model: res.model };
  }
}

export const defaultEmbedder: Embedder = new ApiEmbedder();
