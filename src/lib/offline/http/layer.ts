import { applyRevise, applyTopicPatch } from './schedule';
import { basename, cacheKey, dirname, isAllowedPath, isTempId, splitPath } from './policy';
import { applyWrite, isQueueablePath, type WriteDesc } from './simulate';
import { MemoryHttpStore, type HttpStore } from './storage';
import { StatusStore, type FailedWrite } from './status-store';

type Doc = Record<string, any>;

export interface QueuedWrite {
  id: string;
  seq: number;
  method: string;
  path: string; // may include query
  body: unknown; // parsed JSON or undefined
  createdAt: number;
  tempIds: string[];
  /** How to apply this write to cached GETs when it differs from the request itself (server-computed topic rules). */
  sim?: { method: string; path: string; body: unknown };
}

interface CachedResponse {
  path: string; // pathname
  data: unknown;
  savedAt: number;
}

export type NetFn = (path: string, init: RequestInit) => Promise<any>;

export interface LayerOptions {
  openStore: (uid: string) => Promise<HttpStore>;
  /** Raw network request (no cache/queue), used by replay and revalidation. Must throw ApiError-like {status} for HTTP errors. */
  request: NetFn;
  isOnline: () => boolean;
  makeError: (status: number, message: string) => Error;
  enabled?: () => boolean;
  timeoutMs?: number;
  now?: () => number;
  uuid?: () => string;
  onSynced?: () => void;
  /** Disable automatic backoff timers (tests). */
  noTimers?: boolean;
  status?: StatusStore;
}

export const NEEDS_INTERNET = 'Needs an internet connection';
const TIMEOUT = Symbol('timeout');
const MAX_FAILED = 50;

export function isNetworkError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as any).name === 'TypeError' && typeof (e as any).status !== 'number';
}

const isDoc = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Fields the server fills in from its schema defaults. A queued create has to carry them too, otherwise pages
 * that read them (goal.milestones, topic.revisionLog, status filters...) crash or hide the new item until sync.
 */
function simDefaults(pathname: string): Doc {
  switch (pathname) {
    case '/goals':
      return { description: '', category: 'personal', status: 'active', milestones: [] };
    case '/study/subjects':
      return { plannedHours: 0, weeklyTargetHours: 0 };
    case '/study/topics':
      return { completed: false, mastery: 'not_started', revisionStage: 0, nextRevision: null, lastRevised: null, revisionLog: [], notes: '' };
    case '/study/exams':
      return { type: 'exam', subjectId: null };
    case '/study':
      return { subjectId: null, topicId: null, pausedMinutes: 0, notes: '' };
    case '/journal':
      return { gratitude: [] };
    case '/tasks':
      return { completed: false };
    case '/notifications':
      return { read: false };
    default:
      return {};
  }
}

export class HttpOfflineLayer {
  readonly status: StatusStore;
  private uid: string | null = null;
  private store: HttpStore | null = null;
  private ready: Promise<void> = Promise.resolve();
  private outbox: QueuedWrite[] = [];
  private tempMap: Record<string, string> = {};
  private failed: FailedWrite[] = [];
  private seq = 0;
  private inflight: string | null = null;
  private replaying = false;
  private backoff = 0;
  private nextAttemptAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  private epoch = 0;

  constructor(private o: LayerOptions) {
    this.status = o.status ?? new StatusStore();
  }

  private now() {
    return (this.o.now ?? Date.now)();
  }
  private uuid() {
    if (this.o.uuid) return this.o.uuid();
    const c: any = (globalThis as any).crypto;
    return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }
  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => undefined);
    return run;
  }

  // ------------------------------------------------------------------ lifecycle

  /** Switches the signed-in user. null (logout) stops replay but keeps the device data. */
  setUser(uid: string | null): Promise<void> {
    if (uid === this.uid) return this.ready;
    this.epoch++;
    this.clearRetry();
    const old = this.store;
    this.store = null;
    this.uid = uid;
    this.outbox = [];
    this.tempMap = {};
    this.failed = [];
    this.inflight = null;
    this.backoff = 0;
    this.nextAttemptAt = 0;
    try {
      old?.close();
    } catch {
      // ignore
    }
    this.status.set({ pending: 0, failed: [], stale: false, replaying: false });
    if (!uid) {
      this.ready = Promise.resolve();
      return this.ready;
    }
    const epoch = this.epoch;
    this.ready = (async () => {
      let store: HttpStore;
      try {
        store = await this.o.openStore(uid);
      } catch {
        store = new MemoryHttpStore();
      }
      if (epoch !== this.epoch) {
        store.close();
        return;
      }
      this.store = store;
      try {
        const entries = await store.all<QueuedWrite>('outbox');
        this.outbox = entries.map((e) => e.value).sort((a, b) => a.seq - b.seq);
        this.seq = this.outbox.reduce((m, e) => Math.max(m, e.seq), 0);
        this.tempMap = (await store.get<Record<string, string>>('meta', 'tempMap')) ?? {};
        this.failed = (await store.get<FailedWrite[]>('meta', 'failed')) ?? [];
      } catch {
        // start empty
      }
      this.publish();
    })();
    return this.ready;
  }

  private publish() {
    this.status.set({ pending: this.outbox.length, failed: [...this.failed] });
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  async clearFailed() {
    this.failed = [];
    await this.store?.put('meta', 'failed', []).catch(() => undefined);
    this.publish();
  }

  getOutbox(): QueuedWrite[] {
    return this.outbox.map((e) => ({ ...e }));
  }

  // ------------------------------------------------------------------ entry point

  private active(path: string, init: RequestInit): boolean {
    if (this.o.enabled && !this.o.enabled()) return false;
    if (!this.uid || !isAllowedPath(path)) return false;
    const m = (init.method ?? 'GET').toUpperCase();
    if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(m)) return false;
    if (init.body !== undefined && init.body !== null && typeof init.body !== 'string') return false;
    return true;
  }

  async handle<T>(path: string, init: RequestInit, net: NetFn): Promise<T> {
    if (!this.active(path, init)) return net(path, init);
    const uid = this.uid;
    await this.ready;
    if (!this.store || uid !== this.uid) return net(path, init);
    const method = (init.method ?? 'GET').toUpperCase();
    return method === 'GET' ? this.read<T>(path, init, net) : this.write<T>(path, method, init, net);
  }

  // ------------------------------------------------------------------ reads

  private async read<T>(path: string, init: RequestInit, net: NetFn): Promise<T> {
    const store = this.store!;
    const key = cacheKey(path);
    const cached = await store.get<CachedResponse>('responses', key).catch(() => undefined);

    if (cached && !this.o.isOnline()) {
      this.status.set({ online: false, stale: true });
      return cached.data as T;
    }
    try {
      let data: any;
      if (cached) {
        const p = net(path, init);
        p.catch(() => undefined);
        const r = await this.withTimeout(p);
        if (r === TIMEOUT) {
          this.status.set({ stale: true });
          p.then((d) => this.saveResponse(key, path, d)).catch(() => undefined);
          return cached.data as T;
        }
        data = r;
      } else {
        data = await net(path, init);
      }
      data = this.reapplyPending(splitPath(path).pathname, data);
      await this.saveResponse(key, path, data);
      this.status.set({ online: true, stale: false });
      if (this.outbox.length) void this.replay();
      return data as T;
    } catch (e) {
      if (isNetworkError(e)) {
        this.status.set({ online: false });
        if (cached) {
          this.status.set({ stale: true });
          return cached.data as T;
        }
      }
      throw e;
    }
  }

  private withTimeout<T>(p: Promise<T>): Promise<T | typeof TIMEOUT> {
    const ms = this.o.timeoutMs ?? 8000;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve(TIMEOUT), ms);
      (t as any).unref?.();
      p.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        },
      );
    });
  }

  private async saveResponse(key: string, path: string, data: unknown) {
    if (!this.store) return;
    const rec: CachedResponse = { path: splitPath(path).pathname, data, savedAt: this.now() };
    await this.store.put('responses', key, rec).catch(() => undefined);
  }

  private reapplyPending(pathname: string, data: unknown): unknown {
    let cur = data;
    for (const e of this.outbox) {
      const w = this.descOf(e);
      cur = applyWrite(pathname, cur, w).data;
    }
    return cur;
  }

  private descOf(e: QueuedWrite): WriteDesc {
    const s = e.sim ?? { method: e.method, path: e.path, body: e.body };
    const simDoc = e.method === 'POST' ? (e as any).simDoc : undefined;
    return { method: s.method, path: splitPath(s.path).pathname, body: s.body, simDoc };
  }

  // ------------------------------------------------------------------ writes

  private async write<T>(path: string, method: string, init: RequestInit, net: NetFn): Promise<T> {
    const tm = this.tempMap;
    const rewrite = (s: string) => this.rewriteStr(s, tm);
    const rpath = rewrite(path);
    const rinit: RequestInit = init.body ? { ...init, body: rewrite(init.body as string) } : init;

    let body: unknown;
    if (rinit.body) {
      try {
        body = JSON.parse(rinit.body as string);
      } catch {
        return net(rpath, rinit); // not JSON: never queued
      }
    }

    const mustQueue = this.outbox.length > 0 || !this.o.isOnline();
    if (!mustQueue) {
      try {
        const result = await net(rpath, rinit);
        this.status.set({ online: true });
        await this.applyToCaches({ method, path: splitPath(rpath).pathname, body, simDoc: method === 'POST' && isDoc(result) ? result : undefined }, result);
        return result as T;
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        this.status.set({ online: false });
      }
    }
    return this.withLock(() => this.enqueue<T>(rpath, method, body)) as Promise<T>;
  }

  private rewriteStr(s: string, map: Record<string, string>): string {
    if (!s.includes('tmp_')) return s;
    let out = s;
    for (const [tmp, real] of Object.entries(map)) if (out.includes(tmp)) out = out.split(tmp).join(real);
    return out;
  }

  private async findTopic(id: string): Promise<Doc | undefined> {
    const all = await this.store!.all<CachedResponse>('responses');
    for (const { value } of all) {
      if (!value.path.startsWith('/study/topics')) continue;
      const d = value.data;
      if (Array.isArray(d)) {
        const hit = d.find((e) => isDoc(e) && (e._id ?? e.id) === id);
        if (hit) return hit;
      } else if (isDoc(d) && (d._id ?? d.id) === id) return d;
    }
    return undefined;
  }

  private async enqueue<T>(path: string, method: string, body: unknown): Promise<T> {
    const { pathname } = splitPath(path);
    const last = basename(pathname);
    const need = () => this.o.makeError(0, NEEDS_INTERNET);
    let sim: QueuedWrite['sim'];
    let simResult: Doc | undefined;

    // --- server-computed study rules
    const reviseM = /^\/study\/topics\/([^/]+)\/revise$/.exec(pathname);
    const topicM = /^\/study\/topics\/([^/]+)$/.exec(pathname);
    if (reviseM && method === 'POST') {
      const topic = await this.findTopic(reviseM[1]);
      const b = body as Doc | undefined;
      if (!topic || !b || typeof b.date !== 'string' || !['again', 'good', 'easy'].includes(b.rating)) throw need();
      simResult = applyRevise(topic, { date: b.date, rating: b.rating });
      sim = { method: 'PATCH', path: `/study/topics/${reviseM[1]}`, body: simResult };
    } else if (topicM && method === 'PATCH' && isDoc(body) && (body.completed !== undefined || body.mastery !== undefined)) {
      const topic = await this.findTopic(topicM[1]);
      if (!topic) throw need();
      simResult = applyTopicPatch(topic, body);
      sim = { method: 'PATCH', path: pathname, body: simResult };
    } else if (!isQueueablePath(method, pathname)) {
      throw need();
    }

    // --- DELETE of a record that was never synced: cancel its queued writes
    if (method === 'DELETE' && isTempId(last)) {
      const kill = new Set<string>();
      for (const e of this.outbox) {
        if (e.id === this.inflight) continue;
        if (e.tempIds.includes(last) || e.path.includes(last)) kill.add(e.id);
      }
      if (kill.size) {
        this.outbox = this.outbox.filter((e) => !kill.has(e.id));
        await Promise.all([...kill].map((id) => this.store!.del('outbox', id).catch(() => undefined)));
        await this.applyToCaches({ method: 'DELETE', path: pathname, body: undefined });
        this.publish();
        return { deleted: true } as T;
      }
    }

    const createdAt = this.now();
    let entry: QueuedWrite | null = null;

    if (method === 'POST' && !reviseM) {
      const b = isDoc(body) ? body : {};
      const tmp = `tmp_${this.uuid()}`;
      const iso = new Date(createdAt).toISOString();
      const simDoc: Doc = { ...simDefaults(splitPath(path).pathname), ...b, _id: tmp, userId: this.uid, createdAt: iso, updatedAt: iso };
      entry = { id: this.uuid(), seq: ++this.seq, method, path, body, createdAt, tempIds: [tmp], sim };
      (entry as any).simDoc = simDoc;
      simResult = simDoc;
    } else {
      // --- coalesce
      const target = this.outbox.find(
        (e) =>
          e.id !== this.inflight &&
          !e.sim &&
          !sim &&
          splitPath(e.path).pathname === pathname &&
          (e.method === 'PATCH' || e.method === 'PUT') &&
          (method === 'PATCH' || method === 'PUT'),
      );
      const queuedCreate = this.outbox.find((e) => e.id !== this.inflight && !sim && e.tempIds.includes(last) && e.method === 'POST' && method === 'PATCH');
      if (queuedCreate && isDoc(queuedCreate.body) && isDoc(body)) {
        queuedCreate.body = { ...queuedCreate.body, ...body };
        const sd = (queuedCreate as any).simDoc as Doc;
        (queuedCreate as any).simDoc = { ...sd, ...body, updatedAt: new Date(createdAt).toISOString() };
        await this.store!.put('outbox', queuedCreate.id, queuedCreate).catch(() => undefined);
        simResult = (queuedCreate as any).simDoc;
        await this.applyToCaches({ method, path: pathname, body }, undefined);
        return simResult as T;
      } else if (target && isDoc(target.body) && isDoc(body)) {
        target.body = method === 'PUT' && target.method === 'PUT' ? body : { ...target.body, ...body };
        if (method === 'PUT') target.method = 'PUT';
        await this.store!.put('outbox', target.id, target).catch(() => undefined);
      } else {
        if (method === 'DELETE') {
          // a delete supersedes earlier queued edits of the same doc
          const drop = this.outbox.filter((e) => e.id !== this.inflight && (e.method === 'PATCH' || e.method === 'PUT') && splitPath(e.path).pathname === pathname);
          if (drop.length) {
            this.outbox = this.outbox.filter((e) => !drop.includes(e));
            await Promise.all(drop.map((e) => this.store!.del('outbox', e.id).catch(() => undefined)));
          }
        }
        entry = { id: this.uuid(), seq: ++this.seq, method, path, body, createdAt, tempIds: [], sim };
      }
    }

    if (entry) {
      this.outbox.push(entry);
      await this.store!.put('outbox', entry.id, entry).catch(() => undefined);
    }

    // apply to cached GETs (and compute the simulated response)
    const desc: WriteDesc = entry
      ? this.descOf(entry)
      : { method, path: pathname, body, simDoc: undefined };
    const hit = await this.applyToCaches(desc, undefined);
    this.publish();
    this.status.set({ online: false });

    if (method === 'DELETE') simResult = { deleted: true };
    else if (method !== 'POST') simResult = simResult ?? hit ?? (isDoc(body) ? body : {});

    if (this.o.isOnline()) void this.replay();
    return simResult as T;
  }

  /** Applies a write to every cached GET response; returns the merged doc when one was found. */
  private async applyToCaches(w: WriteDesc, realResult?: unknown): Promise<Doc | undefined> {
    if (!this.store) return undefined;
    let hit: Doc | undefined;
    try {
      let desc = w;
      if (realResult !== undefined && isDoc(realResult) && (w.method === 'PATCH' || w.method === 'PUT')) desc = { ...w, body: realResult };
      const all = await this.store.all<CachedResponse>('responses');
      for (const { key, value } of all) {
        const r = applyWrite(value.path, value.data, desc);
        if (r.hit && !hit) hit = r.hit;
        if (r.changed) await this.store.put('responses', key, { ...value, data: r.data });
      }
    } catch {
      // cache update is best effort
    }
    return hit;
  }

  // ------------------------------------------------------------------ replay

  /** Replays queued writes in order. force=true ignores the backoff window (online event, manual retry). */
  async replay(opts: { force?: boolean } = {}): Promise<void> {
    if (this.replaying || !this.uid || !this.store) return;
    if (this.o.enabled && !this.o.enabled()) return;
    if (!this.o.isOnline() || !this.outbox.length) return;
    if (!opts.force && this.now() < this.nextAttemptAt) return;
    this.replaying = true;
    this.clearRetry();
    this.status.set({ replaying: true });
    const epoch = this.epoch;
    const touched = new Set<string>();
    let ok = 0;
    try {
      while (epoch === this.epoch) {
        const entry = await this.withLock(async () => {
          const head = this.outbox[0];
          this.inflight = head?.id ?? null;
          return head;
        });
        if (!entry) break;
        let result: unknown;
        try {
          const init: RequestInit = { method: entry.method, ...(entry.body !== undefined ? { body: JSON.stringify(entry.body) } : {}) };
          result = await this.o.request(entry.path, init);
        } catch (e: any) {
          if (epoch !== this.epoch) break;
          const st: number | undefined = typeof e?.status === 'number' ? e.status : undefined;
          const transient = st === undefined || st === 0 || st === 401 || st === 408 || st === 429 || st >= 500;
          if (transient) {
            this.status.set({ online: st === undefined ? false : this.status.getSnapshot().online });
            this.scheduleBackoff();
            break;
          }
          await this.withLock(async () => {
            this.outbox = this.outbox.filter((x) => x.id !== entry.id);
            await this.store?.del('outbox', entry.id).catch(() => undefined);
            if (!(entry.method === 'DELETE' && st === 404)) {
              this.failed = [
                { id: entry.id, method: entry.method, path: entry.path, status: st ?? 0, message: String(e?.message ?? 'Rejected'), at: this.now() },
                ...this.failed,
              ].slice(0, MAX_FAILED);
              await this.store?.put('meta', 'failed', this.failed).catch(() => undefined);
            }
            // a rejected create leaves later writes to its temp id with nothing to point at
            for (const tmp of entry.tempIds) await this.dropDependents(tmp);
            this.publish();
          });
          continue;
        }
        if (epoch !== this.epoch) break;
        ok++;
        const { pathname } = splitPath(entry.path);
        touched.add(pathname);
        touched.add(dirname(pathname));
        await this.withLock(async () => {
          this.outbox = this.outbox.filter((x) => x.id !== entry.id);
          await this.store?.del('outbox', entry.id).catch(() => undefined);
          if (entry.method === 'POST' && entry.tempIds.length) {
            const real = isDoc(result) ? String(result._id ?? result.id ?? '') : '';
            if (real) await this.recordTemp(entry.tempIds[0], real);
          }
          this.backoff = 0;
          this.nextAttemptAt = 0;
          this.publish();
        });
      }
    } finally {
      this.inflight = null;
      this.replaying = false;
      if (epoch === this.epoch) this.status.set({ replaying: false });
    }
    if (epoch === this.epoch && ok > 0) {
      if (!this.outbox.length) await this.revalidate(touched);
      this.o.onSynced?.();
    }
  }

  private async dropDependents(tmp: string) {
    const kill = this.outbox.filter((e) => e.path.includes(tmp) || e.tempIds.includes(tmp));
    this.outbox = this.outbox.filter((e) => !kill.includes(e));
    await Promise.all(kill.map((e) => this.store?.del('outbox', e.id).catch(() => undefined)));
  }

  private async recordTemp(tmp: string, real: string) {
    this.tempMap = { ...this.tempMap, [tmp]: real };
    await this.store?.put('meta', 'tempMap', this.tempMap).catch(() => undefined);
    const map = { [tmp]: real };
    for (const e of this.outbox) {
      const before = JSON.stringify([e.path, e.body, e.sim, (e as any).simDoc]);
      if (!before.includes(tmp)) continue;
      const after = JSON.parse(before.split(tmp).join(real));
      [e.path, e.body, e.sim, (e as any).simDoc] = after;
      await this.store?.put('outbox', e.id, e).catch(() => undefined);
    }
    try {
      for (const { key, value } of await this.store!.all<CachedResponse>('responses')) {
        const s = JSON.stringify(value);
        if (s.includes(tmp)) await this.store!.put('responses', key, JSON.parse(this.rewriteStr(s, map)));
      }
    } catch {
      // ignore
    }
  }

  private scheduleBackoff() {
    this.backoff = this.backoff ? Math.min(this.backoff * 2, 300_000) : 2000;
    this.nextAttemptAt = this.now() + this.backoff;
    if (this.o.noTimers) return;
    const epoch = this.epoch;
    this.retryTimer = setTimeout(() => {
      if (epoch === this.epoch) void this.replay({ force: true });
    }, this.backoff);
    (this.retryTimer as any).unref?.();
  }

  /** Refetches the cached GETs touched by replayed writes so the cache reflects server truth (real ids, computed fields). */
  private async revalidate(pathnames: Set<string>) {
    const store = this.store;
    if (!store) return;
    try {
      for (const { key, value } of await store.all<CachedResponse>('responses')) {
        if (!pathnames.has(value.path)) continue;
        const target = key; // key is pathname[?query], valid as a request path
        try {
          const data = await this.o.request(target, { method: 'GET' });
          await store.put('responses', key, { path: value.path, data, savedAt: this.now() });
        } catch {
          // keep the cached copy
        }
      }
    } catch {
      // ignore
    }
  }
}
