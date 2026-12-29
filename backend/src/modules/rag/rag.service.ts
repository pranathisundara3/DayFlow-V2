import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AskDto, EmbedDto } from './rag.dto';
import { ECHOED_PASSAGES, RAG_SYSTEM_PROMPT, buildUserPrompt, normalizeVector, usedPassageIds } from './rag-prompt';

type ProviderName = 'gemini' | 'groq' | 'anthropic';
interface Provider {
  name: ProviderName;
  key: string;
  model: string;
}

// Google retires embedding/chat models regularly. Checked with ListModels: all three support embedContent.
// Vectors from different models are NOT comparable, so the model name is returned and the client re-indexes on change.
const EMBED_MODELS = ['gemini-embedding-001', 'gemini-embedding-2', 'gemini-embedding-2-preview'];
const EMBED_DIM = 768; // Matryoshka-truncated; small enough to store on a phone.
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];
const GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
const MAX_TOKENS = 1500;
const TIMEOUT_MS = 45_000;
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

class UpstreamError extends Error {
  constructor(readonly provider: ProviderName, readonly status: number) {
    super(`${provider} responded with status ${status}`);
  }
}

const env = (name: string) => process.env[name]?.trim() || '';

function embedModels(): string[] {
  const forced = env('GEMINI_EMBED_MODEL');
  return forced ? [forced] : EMBED_MODELS;
}

function resolveProviders(): Provider[] {
  const candidates: Provider[] = [
    { name: 'gemini', key: env('GEMINI_API_KEY'), model: env('GEMINI_MODEL') || GEMINI_MODELS[0] },
    { name: 'groq', key: env('GROQ_API_KEY'), model: env('GROQ_MODEL') || GROQ_MODELS[0] },
    { name: 'anthropic', key: env('ANTHROPIC_API_KEY'), model: env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5' },
  ].filter((c) => c.key) as Provider[];
  const forced = env('AI_PROVIDER').toLowerCase();
  return [...candidates.filter((c) => c.name === forced), ...candidates.filter((c) => c.name !== forced)];
}

async function chat(provider: Provider, system: string, user: string, signal: AbortSignal): Promise<string> {
  if (provider.name === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: { 'x-api-key': provider.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: provider.model, max_tokens: MAX_TOKENS, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!res.ok) throw new UpstreamError(provider.name, res.status);
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    return (data.content ?? []).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n');
  }

  if (provider.name === 'gemini') {
    const models = env('GEMINI_MODEL') ? [provider.model] : GEMINI_MODELS;
    let lastStatus = 0;
    for (const model of models) {
      const res = await fetch(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal,
        headers: { 'x-goog-api-key': provider.key, 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: MAX_TOKENS },
        }),
      });
      if (res.status === 404 || res.status === 503) {
        lastStatus = res.status;
        continue;
      }
      if (!res.ok) throw new UpstreamError(provider.name, res.status);
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      return (data.candidates?.[0]?.content?.parts ?? []).map((p) => (typeof p.text === 'string' ? p.text : '')).join('\n');
    }
    throw new UpstreamError(provider.name, lastStatus || 502);
  }

  const models = env('GROQ_MODEL') ? [provider.model] : GROQ_MODELS;
  let lastStatus = 0;
  for (const model of models) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { authorization: `Bearer ${provider.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: MAX_TOKENS,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (res.status === 404 || res.status === 503) {
      lastStatus = res.status;
      continue;
    }
    if (!res.ok) throw new UpstreamError(provider.name, res.status);
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  }
  throw new UpstreamError(provider.name, lastStatus || 502);
}

@Injectable()
export class RagService {
  private readonly logger = new Logger(RagService.name);
  private readonly embedHits = new Map<string, number[]>();
  private readonly askHits = new Map<string, number[]>();

  private checkRate(store: Map<string, number[]>, userId: string, limit: number, windowMs: number, message: string): void {
    const now = Date.now();
    for (const [key, times] of store) {
      if (key !== userId && times.every((t) => now - t >= windowMs)) store.delete(key);
    }
    const recent = (store.get(userId) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      store.set(userId, recent);
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    store.set(userId, recent);
  }

  status(): { configured: boolean; model?: string } {
    if (!env('GEMINI_API_KEY')) return { configured: false };
    return { configured: true, model: embedModels()[0] };
  }

  async embed(userId: string, dto: EmbedDto): Promise<{ vectors: number[][]; model: string; dim: number }> {
    const key = env('GEMINI_API_KEY');
    if (!key) throw new ServiceUnavailableException('Embeddings are not configured');
    // 600 batches/hour: a full re-index of a large notebook (thousands of chunks) still fits.
    this.checkRate(this.embedHits, userId, 600, 60 * 60 * 1000, 'Embedding limit reached. Try again later.');

    const taskType = dto.kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';
    let lastStatus = 0;
    for (const model of embedModels()) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const res = await fetch(`${GEMINI_BASE}/${encodeURIComponent(model)}:batchEmbedContents`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
          body: JSON.stringify({
            requests: dto.texts.map((text) => ({
              model: `models/${model}`,
              content: { parts: [{ text: text.trim() || ' ' }] },
              taskType,
              outputDimensionality: EMBED_DIM,
            })),
          }),
        });
        if (res.status === 404 || res.status === 503) {
          lastStatus = res.status;
          this.logger.warn(`Embedding model ${model} responded with status ${res.status}`);
          continue;
        }
        if (!res.ok) {
          this.logger.warn(`Embeddings API responded with status ${res.status}`);
          if (res.status === 429) throw new HttpException('The embeddings provider is busy. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
          throw new BadGatewayException('The embeddings service could not complete the request.');
        }
        const data = (await res.json()) as { embeddings?: { values?: number[] }[] };
        const vectors = (data.embeddings ?? []).map((e) => e.values ?? []);
        if (vectors.length !== dto.texts.length || vectors.some((v) => v.length === 0)) {
          throw new BadGatewayException('The embeddings service returned an unexpected response.');
        }
        return { vectors: vectors.map(normalizeVector), model, dim: vectors[0].length };
      } catch (err) {
        if (err instanceof HttpException) throw err;
        this.logger.warn(`Embeddings call failed: ${(err as Error).name}`);
        throw new BadGatewayException('The embeddings service could not complete the request.');
      } finally {
        clearTimeout(timer);
      }
    }
    if (lastStatus === 503) throw new HttpException('The embeddings provider is busy. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    throw new BadGatewayException('The embeddings service could not complete the request.');
  }

  async ask(userId: string, dto: AskDto): Promise<{ answer: string; used: string[] }> {
    const providers = resolveProviders();
    if (providers.length === 0) {
      throw new ServiceUnavailableException('AI is not configured. Add GEMINI_API_KEY (free) or GROQ_API_KEY (free) to the backend .env.');
    }
    this.checkRate(this.askHits, userId, 60, 60 * 60 * 1000, 'AI request limit reached. Try again later.');
    if (dto.passages.length === 0) {
      return { answer: "I couldn't find anything in your notes related to that.", used: [] };
    }

    const user = buildUserPrompt(dto.question, dto.passages);
    let rateLimited = false;
    for (const provider of providers) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const answer = (await chat(provider, RAG_SYSTEM_PROMPT, user, controller.signal)).replace(ECHOED_PASSAGES, '').trim();
        if (answer) return { answer, used: usedPassageIds(answer, dto.passages) };
        this.logger.warn(`${provider.name} returned an empty response`);
      } catch (err) {
        // Provider and status only; never the key or the upstream body.
        if (err instanceof UpstreamError) {
          this.logger.warn(`${err.provider} API responded with status ${err.status}`);
          if (err.status === 429) rateLimited = true;
        } else {
          this.logger.warn(`${provider.name} call failed: ${(err as Error).name}`);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    if (rateLimited) throw new HttpException('The AI provider is busy or its free limit was reached. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    throw new BadGatewayException('The AI service could not complete the request. Please try again.');
  }
}
