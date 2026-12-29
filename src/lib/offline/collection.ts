import type { LocalStore } from './local-store';
import { META_MAX_SEEN } from './sync-engine';
import { newId, nextTimestamp } from './merge';
import type { Entity, SyncRecord } from './types';

/** Tiny pub/sub keyed by collection name; fired on local writes and when pulled records are applied. */
export class ChangeBus {
  private subs = new Map<string, Set<() => void>>();
  subscribe(collection: string, fn: () => void): () => void {
    let set = this.subs.get(collection);
    if (!set) this.subs.set(collection, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }
  emit(collection: string): void {
    this.subs.get(collection)?.forEach((fn) => fn());
  }
}

function toEntity<T extends object>(r: SyncRecord): Entity<T> {
  return { ...(r.data as T), id: r.id, updatedAt: r.updatedAt, deletedAt: r.deletedAt };
}

/**
 * Typed view over one synced collection. Writes go to the local store first (and the outbox) and return
 * immediately; the sync engine pushes them whenever the network allows.
 *
 * To add a collection: define its field type, then `db.collection<MyType>('name')`, and allowlist 'name' in
 * backend/src/modules/sync/sync.module.ts (COLLECTIONS).
 */
export class SyncedCollection<T extends object> {
  constructor(
    readonly name: string,
    private readonly store: LocalStore,
    private readonly bus: ChangeBus,
    private readonly onWrite: () => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Live (non-deleted) records, optionally filtered. */
  async list(filter?: (item: Entity<T>) => boolean): Promise<Entity<T>[]> {
    const rows = (await this.store.listRecords(this.name)).filter((r) => r.deletedAt === null).map((r) => toEntity<T>(r));
    return filter ? rows.filter(filter) : rows;
  }

  async get(id: string): Promise<Entity<T> | undefined> {
    const r = await this.store.getRecord(this.name, id);
    return r && r.deletedAt === null ? toEntity<T>(r) : undefined;
  }

  /** Creates (no id) or replaces (existing id) a record. `data` is stored whole; pass the complete item. */
  async put(item: T & { id?: string }): Promise<Entity<T>> {
    const { id: givenId, updatedAt: _u, deletedAt: _d, ...data } = item as T & { id?: string; updatedAt?: number; deletedAt?: number | null };
    void _u;
    void _d;
    const id = givenId ?? newId();
    const prev = await this.store.getRecord(this.name, id);
    const record: SyncRecord = {
      collection: this.name,
      id,
      data: data as Record<string, unknown>,
      updatedAt: await this.stamp(prev),
      deletedAt: null,
    };
    await this.store.commitLocal([record]);
    this.changed();
    return toEntity<T>(record);
  }

  /** Shallow-merges `patch` into an existing record. Returns undefined if it does not exist. */
  async update(id: string, patch: Partial<T>): Promise<Entity<T> | undefined> {
    const prev = await this.store.getRecord(this.name, id);
    if (!prev || prev.deletedAt !== null) return undefined;
    const record: SyncRecord = { ...prev, data: { ...prev.data, ...(patch as Record<string, unknown>) }, updatedAt: await this.stamp(prev) };
    await this.store.commitLocal([record]);
    this.changed();
    return toEntity<T>(record);
  }

  /** Soft delete: keeps a tombstone so the deletion syncs to the server and other devices. */
  async remove(id: string): Promise<void> {
    const prev = await this.store.getRecord(this.name, id);
    if (!prev || prev.deletedAt !== null) return;
    const updatedAt = await this.stamp(prev);
    await this.store.commitLocal([{ ...prev, updatedAt, deletedAt: updatedAt }]);
    this.changed();
  }

  subscribe(fn: () => void): () => void {
    return this.bus.subscribe(this.name, fn);
  }

  private async stamp(prev: SyncRecord | undefined): Promise<number> {
    const maxSeen = await this.store.getMeta<number>(META_MAX_SEEN);
    return nextTimestamp(this.now(), prev?.updatedAt, maxSeen);
  }

  private changed() {
    this.bus.emit(this.name);
    this.onWrite();
  }
}
