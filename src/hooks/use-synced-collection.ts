'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import type { SyncedCollection } from '@/lib/offline/collection';
import { closeOfflineDb, openOfflineDb, type OfflineDb } from '@/lib/offline/session';
import type { Entity } from '@/lib/offline/types';

/** The offline database of the signed-in user (null while opening, or when signed out; signing out stops syncing). */
export function useOfflineDb(): OfflineDb | null {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const [db, setDb] = useState<OfflineDb | null>(null);

  useEffect(() => {
    if (!uid) {
      setDb(null);
      void closeOfflineDb();
      return;
    }
    let cancelled = false;
    openOfflineDb(uid)
      .then((d) => !cancelled && setDb(d))
      .catch((err) => console.error('[offline] Could not start the offline layer', err));
    return () => {
      cancelled = true;
    };
  }, [uid]);

  return db;
}

interface Options<T extends object> {
  /** Keep only matching items. Pair with `filterKey`: the list reloads when the key changes, not on every render. */
  where?: (item: Entity<T>) => boolean;
  filterKey?: string;
  sort?: (a: Entity<T>, b: Entity<T>) => number;
}

/**
 * Live list of a synced collection. Reads come from the device, so it works offline, and it refreshes after local
 * writes and after sync pulls changes in.
 */
export function useSyncedCollection<T extends object>(name: string, options: Options<T> = {}) {
  const db = useOfflineDb();
  const collection: SyncedCollection<T> | null = db ? db.collection<T>(name) : null;
  const [items, setItems] = useState<Entity<T>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const opts = useRef(options);
  opts.current = options;
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!collection) return;
    const id = ++seq.current;
    try {
      const rows = await collection.list(opts.current.where);
      if (opts.current.sort) rows.sort(opts.current.sort);
      if (id !== seq.current) return;
      setItems(rows);
      setError(null);
    } catch (err) {
      if (id === seq.current) setError(err instanceof Error ? err : new Error('Could not read local data'));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [collection]);

  useEffect(() => {
    if (!collection) return;
    setLoading(true);
    void reload();
    return collection.subscribe(() => void reload());
  }, [collection, reload, options.filterKey]);

  return { items, loading: loading || !collection, error, collection, reload };
}
