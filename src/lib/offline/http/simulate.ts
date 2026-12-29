import { basename, dirname } from './policy';

type Doc = Record<string, any>;

export interface WriteDesc {
  method: string;
  path: string; // pathname only
  body: any;
  /** For POST: the simulated created document (already has its tmp _id). */
  simDoc?: Doc;
}

const idOf = (el: any): string | undefined => (el && typeof el === 'object' ? el._id ?? el.id : undefined);
const isDoc = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function matches(el: Doc, key: string | undefined, date?: string): boolean {
  if (key !== undefined && idOf(el) === key) return true;
  return date !== undefined && el.date === date;
}

/** Applies one queued/simulated write to one cached GET response. Pure; returns the new data and, when a doc was merged, the result. */
export function applyWrite(getPathname: string, data: unknown, w: WriteDesc): { data: unknown; changed: boolean; hit?: Doc } {
  const unchanged = { data, changed: false };
  const method = w.method.toUpperCase();

  if (method === 'POST') {
    if (getPathname === w.path && Array.isArray(data) && w.simDoc) {
      const id = idOf(w.simDoc);
      if (id !== undefined && data.some((e) => idOf(e) === id)) return unchanged;
      return { data: [...data, w.simDoc], changed: true, hit: w.simDoc };
    }
    return unchanged;
  }

  const parent = dirname(w.path);
  const id = basename(w.path);
  const body: Doc = isDoc(w.body) ? w.body : {};

  if (method === 'DELETE') {
    if (getPathname === parent && Array.isArray(data)) {
      const next = data.filter((e) => !(isDoc(e) && matches(e, id, id)));
      return next.length === data.length ? unchanged : { data: next, changed: true };
    }
    return unchanged;
  }

  if (method !== 'PATCH' && method !== 'PUT') return unchanged;
  const replace = method === 'PUT';

  // singleton object at the same path (/users/me, /habits/gym, /planner?..., /expenses/budget, /health-logs/:date)
  if (getPathname === w.path && isDoc(data)) {
    const merged = { ...data, ...body };
    return { data: merged, changed: true, hit: merged };
  }
  // list at the parent path: update the element addressed by the last segment
  if (getPathname === parent && Array.isArray(data)) {
    let hit: Doc | undefined;
    const next = data.map((e) => {
      if (isDoc(e) && matches(e, id, id)) {
        hit = { ...e, ...body };
        return hit;
      }
      return e;
    });
    if (hit) return { data: next, changed: true, hit };
    if (replace && DATE.test(id)) {
      const created = { ...body, date: id, ...(w.simDoc ? { _id: w.simDoc._id } : {}) };
      return { data: [...data, created], changed: true, hit: created };
    }
    return unchanged;
  }
  // list at the same path, element identified from the body (e.g. PATCH /habits {_id,...}, PUT /planner {date,...})
  if (getPathname === w.path && Array.isArray(data)) {
    const key = body._id ?? body.id;
    const date = typeof body.date === 'string' ? body.date : undefined;
    if (key === undefined && date === undefined) return unchanged;
    let hit: Doc | undefined;
    const next = data.map((e) => {
      if (isDoc(e) && matches(e, key, date)) {
        hit = { ...e, ...body };
        return hit;
      }
      return e;
    });
    if (hit) return { data: next, changed: true, hit };
    if (replace && date) {
      const created = { ...body };
      return { data: [...data, created], changed: true, hit: created };
    }
  }
  return unchanged;
}

/** Whether a PATCH/PUT/DELETE/POST at this path can be queued at all (otherwise the page must be told "needs internet"). */
export function isQueueablePath(method: string, pathname: string): boolean {
  const m = method.toUpperCase();
  if (m === 'POST') {
    // creates only; nested actions such as /habits/:id/completions or /study/topics/:id/revise are handled elsewhere
    return /^\/(tasks|notes|goals|credentials|notifications|habits|study|study\/subjects|study\/topics|study\/exams|expenses\/transactions|journal|planner|health-logs)$/.test(pathname);
  }
  return true;
}
