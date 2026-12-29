'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CloudOff, Loader2, RefreshCw, Search, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { ApiError, apiFetch } from '@/lib/api-client';
import { askNotes, type AskResult } from '@/lib/rag/ask';
import { OfflineError, getIndexStatus, getLastProgress, subscribeProgress, syncIndex, type IndexProgress, type IndexStatus } from '@/lib/rag/indexer';
import { wipeVectorStore } from '@/lib/rag/vector-store';
import { IndexCard } from './IndexCard';
import { Markdown } from './Markdown';
import { Sources } from './Sources';

function syncMessage(e: unknown): string {
  if (e instanceof OfflineError) return e.message;
  if (e instanceof ApiError) {
    if (e.status === 429) return 'The embeddings service is busy or its limit was reached. Try again in a few minutes; progress so far is saved.';
    if (e.status === 503) return 'Embeddings are not configured on the server. Add GEMINI_API_KEY to backend/.env and restart the backend.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Could not update the index.';
}

function askMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return "You've hit the AI limit for now. Try again later.";
    if (e.status === 503) return 'AI is not configured on the server.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

const SUGGESTIONS = ['What did I write about my goals?', 'Summarize my recent journal entries', 'What are my weak study topics?'];

export function AskView() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  const [configured, setConfigured] = useState<boolean | null>(null);
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [progress, setProgress] = useState<IndexProgress | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState('');
  const [result, setResult] = useState<AskResult | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const reqId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refreshStatus = useCallback(async () => {
    if (uid) setStatus(await getIndexStatus(uid));
  }, [uid]);

  const runSync = useCallback(async () => {
    if (!uid) return;
    setSyncError(null);
    setSyncing(true);
    try {
      await syncIndex(uid);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setSyncError(syncMessage(e));
    } finally {
      setSyncing(false);
      setProgress(null);
      await refreshStatus();
    }
  }, [uid, refreshStatus]);

  // Online/offline tracking.
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => subscribeProgress(setProgress), []);

  // On every visit: load the local status, then bring the index up to date in the background.
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    (async () => {
      await refreshStatus();
      let ok = false;
      try {
        const res = await apiFetch<{ configured: boolean }>('/rag/status');
        ok = res.configured;
        if (!cancelled) setConfigured(ok);
      } catch {
        // Offline or backend down: local search still works, so don't block on this.
        if (!cancelled) setConfigured(null);
      }
      if (cancelled) return;
      const running = getLastProgress();
      if (running) {
        setSyncing(true);
        setProgress(running);
      }
      if (ok && navigator.onLine) void runSync();
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [uid, refreshStatus, runSync]);

  const ask = async (text = question) => {
    const q = text.trim();
    if (!uid || !q || asking) return;
    const id = ++reqId.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setQuestion(q);
    setAsked(q);
    setAsking(true);
    setAskError(null);
    setResult(null);
    try {
      const res = await askNotes(uid, q, { signal: ctrl.signal });
      if (id === reqId.current) setResult(res);
    } catch (e) {
      if (id !== reqId.current || (e instanceof DOMException && e.name === 'AbortError')) return;
      setAskError(askMessage(e));
    } finally {
      if (id === reqId.current) setAsking(false);
    }
  };

  const wipe = async () => {
    if (!uid) return;
    setResult(null);
    await wipeVectorStore(uid);
    await refreshStatus();
  };

  const canAsk = !!status && status.chunks > 0;

  return (
    <div className="space-y-4">
      {configured === false && (
        <div className="flex items-start gap-2 rounded-2xl border border-border bg-card p-3 text-sm" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p className="text-muted-foreground">Embeddings are not configured on the server, so new notes can&apos;t be indexed. Add <code className="rounded bg-muted px-1 py-0.5 text-xs">GEMINI_API_KEY</code> to <code className="rounded bg-muted px-1 py-0.5 text-xs">backend/.env</code> and restart the backend. Keyword search over what is already indexed still works.</p>
        </div>
      )}

      {offline && (
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-muted/60 p-3 text-sm text-muted-foreground" role="status">
          <CloudOff className="h-4 w-4 shrink-0" />
          Offline: searching keywords in your on-device index. AI answers return when you reconnect.
        </div>
      )}

      <IndexCard status={status} progress={progress} syncing={syncing} syncError={syncError} offline={offline} onUpdate={() => void runSync()} onWipe={() => void wipe()} />

      <section className="today-card space-y-3" aria-labelledby="ask-q-title">
        <h2 id="ask-q-title" className="today-card-title text-foreground">
          <span className="text-muted-foreground"><Sparkles className="h-4 w-4" /></span>
          Ask a question
        </h2>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => { e.preventDefault(); void ask(); }}
        >
          <label htmlFor="ask-input" className="sr-only">Question about your notes</label>
          <input
            id="ask-input"
            className="pill-input"
            value={question}
            maxLength={500}
            disabled={!canAsk}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={canAsk ? 'e.g. What did I decide about the trip budget?' : syncing ? 'Indexing your notes…' : 'Index your notes first'}
            enterKeyHint="search"
            autoComplete="off"
          />
          <Button type="submit" className="rounded-full" disabled={!canAsk || asking || !question.trim()}>
            {asking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
            Ask
          </Button>
        </form>
        {canAsk && !result && !asking && !askError && (
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" onClick={() => void ask(s)} className="max-w-full truncate rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {s}
              </button>
            ))}
          </div>
        )}
      </section>

      {asking && (
        <div className="today-card space-y-3" aria-busy="true" aria-label="Searching your notes">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <div className="flex gap-2 pt-1"><Skeleton className="h-7 w-28 rounded-full" /><Skeleton className="h-7 w-32 rounded-full" /></div>
        </div>
      )}

      {askError && (
        <div className="today-card flex items-start gap-3" role="alert">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="space-y-2">
            <p className="text-sm">{askError}</p>
            <Button size="sm" variant="outline" className="rounded-full" onClick={() => void ask(asked)}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Try again</Button>
          </div>
        </div>
      )}

      {result && !asking && (
        <article className="today-card space-y-4" aria-live="polite" aria-label="Answer">
          <p className="text-xs text-muted-foreground">{asked}</p>
          {result.notice && (
            <div className="flex items-start gap-2 rounded-2xl bg-muted/60 p-3 text-sm text-muted-foreground" role="status">
              <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{result.notice}{result.error && result.error.status === 429 ? ' You may have hit a rate limit.' : ''}</span>
            </div>
          )}
          {result.answer ? <Markdown content={result.answer} /> : result.sources.length === 0 ? <p className="text-sm text-muted-foreground">No matches in your notes.</p> : null}
          <Sources hits={result.sources} used={result.used} />
        </article>
      )}
    </div>
  );
}
