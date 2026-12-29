'use client';

import { useState } from 'react';
import { AlertTriangle, Database, Loader2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { IndexProgress, IndexStatus } from '@/lib/rag/indexer';

function formatEta(seconds: number | null): string {
  if (seconds == null) return 'estimating…';
  if (seconds < 5) return 'a few seconds left';
  if (seconds < 90) return `about ${Math.round(seconds / 5) * 5}s left`;
  return `about ${Math.ceil(seconds / 60)} min left`;
}

function formatWhen(ts: number | null): string {
  if (!ts) return 'never';
  return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

interface IndexCardProps {
  status: IndexStatus | null;
  progress: IndexProgress | null;
  syncing: boolean;
  syncError: string | null;
  offline: boolean;
  onUpdate: () => void;
  onWipe: () => void;
}

export function IndexCard({ status, progress, syncing, syncError, offline, onUpdate, onWipe }: IndexCardProps) {
  const [confirming, setConfirming] = useState(false);

  if (!status) {
    return (
      <div className="today-card space-y-3" aria-busy="true" aria-label="Loading index status">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-64" />
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
    );
  }

  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  const empty = status.chunks === 0;

  return (
    <section className="today-card space-y-4" aria-labelledby="ask-index-title">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ask-index-title" className="today-card-title text-foreground">
          <span className="text-muted-foreground"><Database className="h-4 w-4" /></span>
          Notes index
        </h2>
        <div className="flex items-center gap-1.5">
          {!empty && !syncing && (
            confirming ? (
              <>
                <span className="text-xs text-muted-foreground">Delete the local index?</span>
                <Button size="sm" variant="destructive" className="h-8 rounded-full" onClick={() => { setConfirming(false); onWipe(); }}>Delete</Button>
                <Button size="sm" variant="ghost" className="h-8 rounded-full" onClick={() => setConfirming(false)}>Cancel</Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" className="h-8 rounded-full text-muted-foreground" onClick={() => setConfirming(true)} aria-label="Delete local index">
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />Wipe
              </Button>
            )
          )}
          <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={onUpdate} disabled={syncing || offline}>
            {syncing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
            {syncing ? 'Updating…' : 'Update index'}
          </Button>
        </div>
      </header>

      {syncing && (
        <div className="space-y-1.5" role="status" aria-live="polite">
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress?.phase === 'embedding' ? pct : undefined} aria-label="Index progress">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress?.phase === 'embedding' ? pct : 4}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {progress?.phase === 'embedding' && progress.total > 0
              ? `Indexing ${progress.done} of ${progress.total} passages, ${formatEta(progress.etaSeconds)}`
              : progress?.phase === 'embedding'
                ? 'Everything is already up to date.'
                : 'Reading your notes…'}
          </p>
        </div>
      )}

      {syncError && !syncing && (
        <div className="flex items-start gap-2 rounded-2xl bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{syncError}</span>
        </div>
      )}

      {empty && !syncing ? (
        <div className="space-y-2 text-sm text-muted-foreground">
          <p className="text-foreground">Nothing is indexed yet.</p>
          <p>Ask my notes searches your <strong className="font-medium text-foreground">notes, journal, study topic notes and goals</strong> and answers from the best matches.</p>
          <p className="flex items-start gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />Text is sent to the embeddings service once per change to build the index. The index and search then live on this device.</p>
        </div>
      ) : (
        <dl className="grid grid-cols-3 gap-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">Passages</dt><dd className="font-semibold tabular-nums">{status.chunks.toLocaleString()}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Items</dt><dd className="font-semibold tabular-nums">{status.records.toLocaleString()}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Last updated</dt><dd className="font-semibold">{formatWhen(status.lastIndexedAt)}</dd></div>
        </dl>
      )}

      {!status.persistent && (
        <p className="text-xs text-muted-foreground">Private browsing or blocked storage: the index is kept in memory and rebuilt on each visit.</p>
      )}
    </section>
  );
}
