import type { LocalStore } from './local-store';
import type { OutboxEntry, RemoteRecord, SyncRecord, SyncStatus, Transport } from './types';

const META_CURSOR = 'serverSeq';
export const META_MAX_SEEN = 'maxSeenUpdatedAt';
export const META_LAST_SYNCED = 'lastSyncedAt';

/** Pull this many sequence numbers behind the saved cursor. Server seq numbers are reserved before the record is
 *  written, so a concurrent push from another device can become visible slightly out of order; re-reading a small
 *  window is harmless because merging is idempotent. */
const PULL_OVERLAP = 10;
const PUSH_CHUNK = 200;
const MAX_PULL_PAGES = 100;

export interface SyncEngineOptions {
  now?: () => number;
  isOnline?: () => boolean;
  intervalMs?: number;
  debounceMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Called with the server records that were actually applied locally. */
  onRemoteApplied?: (records: SyncRecord[]) => void;
}

type Listener = (status: SyncStatus) => void;

export class SyncEngine {
  private status: SyncStatus;
  private listeners = new Set<Listener>();
  private running: Promise<void> | null = null;
  private rerun = false;
  private failures = 0;
  private blockedUntil = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private stopListeners: Array<() => void> = [];
  private started = false;

  private readonly now: () => number;
  private readonly isOnline: () => boolean;
  private readonly intervalMs: number;
  private readonly debounceMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;

  constructor(
    private readonly store: LocalStore,
    private readonly transport: Transport,
    private readonly opts: SyncEngineOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.isOnline = opts.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    this.intervalMs = opts.intervalMs ?? 30_000;
    this.debounceMs = opts.debounceMs ?? 800;
    this.backoffBaseMs = opts.backoffBaseMs ?? 2_000;
    this.backoffMaxMs = opts.backoffMaxMs ?? 5 * 60_000;
    this.status = { online: this.isOnline(), syncing: false, pending: 0, lastSyncedAt: null, error: null };
  }

  getStatus = (): SyncStatus => this.status;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private setStatus(patch: Partial<SyncStatus>) {
    const next = { ...this.status, ...patch };
    if ((Object.keys(next) as Array<keyof SyncStatus>).every((k) => next[k] === this.status[k])) return;
    this.status = next;
    this.listeners.forEach((l) => l(next));
  }

  async refreshPending(): Promise<void> {
    try {
      this.setStatus({ pending: await this.store.countOutbox() });
    } catch {
      // store closed
    }
  }

  /** Called after each local write: updates the pending count and schedules a debounced sync. */
  notifyLocalWrite(): void {
    void this.refreshPending();
    if (!this.started) return;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, this.debounceMs);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.refreshPending();
    void this.store.getMeta<number>(META_LAST_SYNCED).then((t) => t && this.setStatus({ lastSyncedAt: t }));

    if (typeof window !== 'undefined') {
      const onOnline = () => {
        this.setStatus({ online: true });
        void this.syncNow({ force: true });
      };
      const onOffline = () => this.setStatus({ online: false });
      const onVisible = () => {
        if (document.visibilityState === 'visible') void this.syncNow();
      };
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      document.addEventListener('visibilitychange', onVisible);
      this.stopListeners.push(
        () => window.removeEventListener('online', onOnline),
        () => window.removeEventListener('offline', onOffline),
        () => document.removeEventListener('visibilitychange', onVisible),
      );
      this.intervalTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && this.isOnline()) void this.syncNow();
      }, this.intervalMs);
    }
    void this.syncNow({ force: true });
  }

  /** Stops all timers and listeners. Local data is kept. */
  stop(): void {
    this.started = false;
    this.stopListeners.forEach((f) => f());
    this.stopListeners = [];
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.intervalTimer = this.debounceTimer = this.retryTimer = null;
  }

  /** Runs one push+pull cycle. Never runs two at once: a request made mid-sync triggers exactly one follow-up run. */
  syncNow(opts: { force?: boolean } = {}): Promise<void> {
    if (opts.force) this.blockedUntil = 0;
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.rerun = false;
          await this.cycle();
        } while (this.rerun && this.started);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async cycle(): Promise<void> {
    const online = this.isOnline();
    this.setStatus({ online });
    if (!online || this.now() < this.blockedUntil) {
      await this.refreshPending();
      return;
    }
    this.setStatus({ syncing: true });
    try {
      await this.push();
      await this.pull();
      const t = this.now();
      await this.store.setMeta(META_LAST_SYNCED, t);
      this.failures = 0;
      this.blockedUntil = 0;
      this.setStatus({ lastSyncedAt: t, error: null });
    } catch (err) {
      this.failures += 1;
      const delay = Math.min(this.backoffMaxMs, this.backoffBaseMs * 2 ** (this.failures - 1));
      this.blockedUntil = this.now() + delay;
      this.setStatus({ error: err instanceof Error ? err.message : 'Sync failed' });
      if (this.started) {
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          void this.syncNow();
        }, delay);
      }
    } finally {
      this.setStatus({ syncing: false });
      await this.refreshPending();
    }
  }

  private async push(): Promise<void> {
    for (;;) {
      const outbox = await this.store.getOutbox();
      if (outbox.length === 0) return;
      const chunk = outbox.slice(0, PUSH_CHUNK);
      // Read the current payloads now; edits made after this point stay queued (ack ignores newer entries).
      const records: SyncRecord[] = [];
      const orphaned: OutboxEntry[] = [];
      for (const e of chunk) {
        const r = await this.store.getRecord(e.collection, e.id);
        if (r) records.push(r);
        else orphaned.push(e);
      }
      if (orphaned.length) await this.store.ackOutbox(orphaned);
      if (records.length) await this.pushRecords(records);
    }
  }

  /** Pushes a batch. A 400 means the server rejects at least one record permanently; bisect to drop only the poison one(s). */
  private async pushRecords(records: SyncRecord[]): Promise<void> {
    try {
      await this.transport.push(records);
      await this.store.ackOutbox(records.map((r) => ({ collection: r.collection, id: r.id, updatedAt: r.updatedAt })));
      // "ignored" changes lost to a newer server copy; the pull that follows brings that copy down.
    } catch (err) {
      if ((err as { status?: number }).status !== 400) throw err;
      if (records.length === 1) {
        console.warn('[offline] Server rejected a record permanently; dropping it from the queue.', records[0].collection, records[0].id);
        await this.store.ackOutbox([{ collection: records[0].collection, id: records[0].id, updatedAt: records[0].updatedAt }]);
        return;
      }
      const mid = records.length >> 1;
      await this.pushRecords(records.slice(0, mid));
      await this.pushRecords(records.slice(mid));
    }
  }

  private async pull(): Promise<void> {
    let cursor = (await this.store.getMeta<number>(META_CURSOR)) ?? 0;
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const res = await this.transport.pull(Math.max(0, cursor - PULL_OVERLAP));
      const records: RemoteRecord[] = res.records;
      if (records.length) {
        const applied = await this.store.applyRemote(records.map(({ collection, id, data, updatedAt, deletedAt }) => ({ collection, id, data, updatedAt, deletedAt })));
        const prevMax = (await this.store.getMeta<number>(META_MAX_SEEN)) ?? 0;
        const max = records.reduce((m, r) => Math.max(m, r.updatedAt), prevMax);
        if (max > prevMax) await this.store.setMeta(META_MAX_SEEN, max);
        if (applied.length) this.opts.onRemoteApplied?.(applied);
      }
      cursor = Math.max(cursor, res.serverSeq);
      await this.store.setMeta(META_CURSOR, cursor);
      if (!res.hasMore) return;
    }
  }
}
