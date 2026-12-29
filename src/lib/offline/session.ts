import { apiFetch } from '@/lib/api-client';
import { setHttpOfflineUser } from './http';
import { ChangeBus, SyncedCollection } from './collection';
import { openLocalStore, type LocalStore } from './local-store';
import { SyncEngine } from './sync-engine';
import type { PullResult, PushResult, SyncRecord, Transport } from './types';

export const apiTransport: Transport = {
  push: (changes: SyncRecord[]) =>
    apiFetch<PushResult>('/sync/push', {
      method: 'POST',
      body: JSON.stringify({ changes: changes.map(({ collection, id, data, updatedAt, deletedAt }) => ({ collection, id, data, updatedAt, deletedAt })) }),
    }),
  pull: (since: number) => apiFetch<PullResult>(`/sync/pull?since=${since}`),
};

/** Everything the app needs for one signed-in user: a local store, the sync engine, and collection factories. */
export class OfflineDb {
  readonly bus = new ChangeBus();
  readonly engine: SyncEngine;
  private cache = new Map<string, SyncedCollection<object>>();

  constructor(
    readonly userId: string,
    readonly store: LocalStore,
    transport: Transport = apiTransport,
  ) {
    this.engine = new SyncEngine(store, transport, {
      onRemoteApplied: (records) => new Set(records.map((r) => r.collection)).forEach((c) => this.bus.emit(c)),
    });
  }

  collection<T extends object>(name: string): SyncedCollection<T> {
    let c = this.cache.get(name);
    if (!c) {
      c = new SyncedCollection<object>(name, this.store, this.bus, () => this.engine.notifyLocalWrite());
      this.cache.set(name, c);
    }
    return c as unknown as SyncedCollection<T>;
  }

  close() {
    this.engine.stop();
    this.store.close();
  }
}

let active: { userId: string; promise: Promise<OfflineDb> } | null = null;
const activeListeners = new Set<() => void>();

/** Opens (or reuses) the offline database for this user and starts syncing. Switching users stops the previous one. */
export function openOfflineDb(userId: string): Promise<OfflineDb> {
  if (active?.userId === userId) return active.promise;
  // Close the previous user's database first: closeOfflineDb() clears the HTTP offline user, so setting the new one
  // before it (as this used to) left the HTTP cache/queue permanently signed out.
  void closeOfflineDb(true);
  setHttpOfflineUser(userId);
  const promise = (async () => {
    const store = await openLocalStore(userId);
    const db = new OfflineDb(userId, store);
    await importLegacyAgenda(db);
    db.engine.start();
    return db;
  })();
  active = { userId, promise };
  promise.catch(() => {
    if (active?.promise === promise) active = null;
  });
  return promise;
}

/** The offline database of the signed-in user, if one is open (for code outside React, e.g. Capture). */
export function getActiveOfflineDb(): Promise<OfflineDb> | null {
  return active?.promise ?? null;
}

/** Stops syncing and releases the store (logout / user switch). Local data stays on the device. */
export async function closeOfflineDb(keepHttpUser = false): Promise<void> {
  const current = active;
  active = null;
  if (!keepHttpUser) setHttpOfflineUser(null);
  if (current) {
    try {
      (await current.promise).close();
    } catch {
      // failed to open; nothing to close
    }
  }
  activeListeners.forEach((l) => l());
}

// ---------------------------------------------------------------- one-time import of the pre-offline agenda

interface LegacyAgendaItem {
  _id: string;
  date: string;
  title: string;
  time?: string;
  done: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** Deterministic UUID from a 24-hex Mongo ObjectId, so two devices importing the same legacy item produce the same
 *  record id (and the same updatedAt) and never create duplicates. */
export function legacyIdToUuid(oid: string): string {
  const h = oid.toLowerCase().padEnd(24, '0').slice(0, 24);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(12, 15)}-8${h.slice(15, 18)}-${h.slice(18, 24)}000000`;
}

const LEGACY_FLAG = 'legacyAgendaImported';

/**
 * The original agenda lives in Mongo `agenda_items` behind GET /agenda and is NOT migrated server-side. The offline
 * agenda stores its records in `sync_records` instead. So the first time the offline layer starts while online, every
 * existing item is copied once into the local store (and from there pushed to sync_records). Done flag lives in the
 * `meta` store; if the request fails (offline) it is retried on the next start. Imported records are only written if
 * no record with that id exists yet, and they keep the legacy timestamps so they never override newer edits.
 */
async function importLegacyAgenda(db: OfflineDb): Promise<void> {
  try {
    if (await db.store.getMeta<boolean>(LEGACY_FLAG)) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const items = await apiFetch<LegacyAgendaItem[]>('/agenda');
    const records: SyncRecord[] = [];
    for (const it of items) {
      const id = legacyIdToUuid(it._id);
      if (await db.store.getRecord('agenda', id)) continue;
      const ts = Date.parse(it.updatedAt ?? it.createdAt ?? '') || 1;
      records.push({
        collection: 'agenda',
        id,
        data: { date: it.date, title: it.title, done: !!it.done, ...(it.time ? { time: it.time } : {}) },
        updatedAt: ts,
        deletedAt: null,
      });
    }
    if (records.length) await db.store.commitLocal(records);
    await db.store.setMeta(LEGACY_FLAG, true);
  } catch (err) {
    console.warn('[offline] Legacy agenda import failed; will retry next start.', err);
  }
}

/** Notified whenever the active database is closed (used by hooks to reset). */
export function onOfflineDbClosed(fn: () => void): () => void {
  activeListeners.add(fn);
  return () => activeListeners.delete(fn);
}
