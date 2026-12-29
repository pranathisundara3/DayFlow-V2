'use client';

import { useSyncExternalStore, useState } from 'react';
import { CloudOff, RefreshCw, Cloud, CloudAlert } from 'lucide-react';
import { useOfflineDb } from '@/hooks/use-synced-collection';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useHttpOfflineStatus } from './http/status';
import { clearFailedWrites, retryFailedWrites } from './http';
import type { SyncStatus } from './types';

const IDLE: SyncStatus = { online: true, syncing: false, pending: 0, lastSyncedAt: null, error: null };
const noopSubscribe = () => () => {};

export function useSyncStatus(): SyncStatus {
  const db = useOfflineDb();
  return useSyncExternalStore(
    db ? db.engine.subscribe : noopSubscribe,
    db ? db.engine.getStatus : () => IDLE,
    () => IDLE,
  );
}

/** Small header pill: Offline / Syncing / N pending / Synced / Sync issue. Renders nothing while signed out. */
export function SyncBadge({ className }: { className?: string }) {
  const db = useOfflineDb();
  const base = useSyncStatus();
  const http = useHttpOfflineStatus();
  const [busy, setBusy] = useState(false);
  if (!db) return null;
  // queued writes from the HTTP offline layer count as pending too
  const s: SyncStatus = { ...base, pending: base.pending + http.pending, online: base.online && http.online };

  let label: string;
  let Icon = Cloud;
  let tone = 'text-muted-foreground';
  if (!s.online) {
    label = s.pending > 0 ? `Offline · ${s.pending} pending` : 'Offline';
    Icon = CloudOff;
    tone = 'text-foreground';
  } else if (s.syncing) {
    label = 'Syncing';
    Icon = RefreshCw;
    tone = 'text-primary';
  } else if (http.failed.length > 0 && !s.error) {
    label = `${http.failed.length} change${http.failed.length === 1 ? '' : 's'} not saved`;
    Icon = CloudAlert;
    tone = 'text-destructive';
  } else if (s.error) {
    label = s.pending > 0 ? `${s.pending} pending` : s.online ? 'Reconnecting…' : 'Sync issue';
    Icon = CloudAlert;
    tone = 'text-destructive';
  } else if (s.pending > 0) {
    label = `${s.pending} pending`;
  } else if (http.stale) {
    label = 'Showing saved data';
    Icon = CloudOff;
  } else {
    label = 'Online';
  }

  const pill = (
    <span
      role="status"
      aria-live="polite"
      title={s.error ?? (s.lastSyncedAt ? `Last synced ${new Date(s.lastSyncedAt).toLocaleTimeString()}` : undefined)}
      className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-muted/60 px-2.5 py-1 text-xs font-medium', tone, className)}
    >
      <Icon className={cn('h-3.5 w-3.5', s.syncing && s.online && 'animate-spin')} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );

  // Changes the server rejected: let the user retry or dismiss them instead of just counting them.
  if (http.failed.length === 0) return pill;
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${label}. Show details`}>
          {pill}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 text-sm">
        <p className="font-medium">Some changes could not be saved</p>
        <ul className="max-h-48 space-y-2 overflow-y-auto text-xs text-muted-foreground">
          {http.failed.map((f) => (
            <li key={f.id}>
              <span className="font-medium text-foreground">{f.method} {f.path}</span>
              <br />
              {f.message || `Rejected (${f.status})`}
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(clearFailedWrites)}>Dismiss</Button>
          <Button size="sm" disabled={busy} onClick={() => run(retryFailedWrites)}>Retry</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
