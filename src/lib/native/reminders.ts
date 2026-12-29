import { cancelNotifications, pendingNotificationIds, scheduleNotification } from './notifications';

/** Minimal agenda item shape (matches Entity<AgendaFields>). */
export interface ReminderItem {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  time?: string; // HH:mm
  done: boolean;
  deletedAt: number | null;
}

export interface MapEntry {
  nid: number;
  at: number;
  sig: string;
}
export type ReminderMap = Record<string, MapEntry>;

export interface PlannedNotification {
  key: string;
  nid: number;
  at: number;
  title: string;
  body: string;
  sig: string;
}

export interface Plan {
  toSchedule: PlannedNotification[];
  toCancel: { key: string; nid: number }[];
  nextMap: ReminderMap;
}

export const DEFAULT_LEAD_MINUTES = 10;
export const DIGEST_HOUR = 8;
export const MAX_DAYS_AHEAD = 60;
export const MAX_SCHEDULED = 50;

const LEAD_KEY = 'dayflow-reminder-lead';
const MAP_KEY = 'dayflow-reminders-map';

/** Stable positive 31-bit integer (fits the plugin's i32) derived from a string with FNV-1a. */
export function stableId(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const id = h & 0x7fffffff;
  return id === 0 ? 1 : id;
}

function localTime(date: string, hhmm: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!d || !t) return null;
  const h = Number(t[1]);
  const m = Number(t[2]);
  if (h > 23 || m > 59) return null;
  const ms = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h, m, 0, 0).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Pure planning step: agenda items + now + what is already scheduled -> what to schedule / cancel.
 * Idempotent: running it again with `nextMap` yields an empty plan.
 */
export function planReminders(input: { items: ReminderItem[]; now: number; leadMinutes: number; map: ReminderMap }): Plan {
  const { items, now, map } = input;
  const lead = Math.max(0, Math.floor(input.leadMinutes)) * 60000;
  const horizon = now + MAX_DAYS_AHEAD * 24 * 3600 * 1000;

  type Wanted = { key: string; at: number; title: string; body: string; sig: string };
  const wanted: Wanted[] = [];
  const untimed = new Map<string, ReminderItem[]>();

  for (const item of items) {
    if (item.deletedAt || item.done || !item.title) continue;
    if (item.time) {
      const start = localTime(item.date, item.time);
      if (start === null) continue;
      const at = start - lead;
      if (at <= now || at > horizon) continue;
      const body = lead > 0 ? `Starts at ${item.time}` : `Now, ${item.time}`;
      wanted.push({ key: item.id, at, title: item.title, body, sig: `${at}|${item.title}|${body}` });
    } else {
      const list = untimed.get(item.date) ?? [];
      list.push(item);
      untimed.set(item.date, list);
    }
  }
  for (const [date, list] of untimed) {
    const at = localTime(date, `${DIGEST_HOUR}:00`);
    if (at === null || at <= now || at > horizon) continue;
    const body = list.length === 1 ? '1 thing planned today' : `${list.length} things planned today`;
    const titles = list.map((i) => i.title).sort().join('\u0001');
    wanted.push({ key: `digest:${date}`, at, title: 'Today on DayFlow', body, sig: `${at}|${body}|${titles}` });
  }

  wanted.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  const capped = wanted.slice(0, MAX_SCHEDULED);
  const wantedKeys = new Set(capped.map((w) => w.key));

  const used = new Set<number>();
  const nextMap: ReminderMap = {};
  const toSchedule: PlannedNotification[] = [];
  const toCancel: { key: string; nid: number }[] = [];

  for (const w of capped) {
    const existing = map[w.key];
    if (existing && existing.sig === w.sig && existing.at === w.at) {
      nextMap[w.key] = existing;
      used.add(existing.nid);
    }
  }
  for (const w of capped) {
    if (nextMap[w.key]) continue;
    const existing = map[w.key];
    let nid = existing?.nid ?? stableId(w.key);
    while (used.has(nid)) {
      nid = (nid % 0x7fffffff) + 1;
    }
    used.add(nid);
    nextMap[w.key] = { nid, at: w.at, sig: w.sig };
    toSchedule.push({ ...w, nid });
  }
  for (const [key, entry] of Object.entries(map)) {
    if (wantedKeys.has(key)) continue;
    // Already fired (or about to): nothing to cancel, just forget it.
    if (entry.at > now) toCancel.push({ key, nid: entry.nid });
  }
  return { toSchedule, toCancel, nextMap };
}

export function loadLeadMinutes(): number {
  try {
    const raw = localStorage.getItem(LEAD_KEY);
    if (raw === null) return DEFAULT_LEAD_MINUTES;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 1440 ? Math.floor(n) : DEFAULT_LEAD_MINUTES;
  } catch {
    return DEFAULT_LEAD_MINUTES;
  }
}

export function saveLeadMinutes(minutes: number): void {
  try {
    localStorage.setItem(LEAD_KEY, String(minutes));
  } catch {
    // ignore
  }
}

function loadMap(): ReminderMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(MAP_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as ReminderMap) : {};
  } catch {
    return {};
  }
}

function saveMap(map: ReminderMap) {
  try {
    localStorage.setItem(MAP_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

let running: Promise<void> | null = null;
let again: { items: ReminderItem[]; verify: boolean } | null = null;

/** Applies the plan to the OS. Calls are serialized; the latest request wins. `verify` re-checks the OS pending list. */
export function reconcileReminders(items: ReminderItem[], opts: { verify?: boolean } = {}): Promise<void> {
  if (running) {
    again = { items, verify: !!opts.verify || !!again?.verify };
    return running;
  }
  running = (async () => {
    try {
      let next: { items: ReminderItem[]; verify: boolean } | null = { items, verify: !!opts.verify };
      while (next) {
        again = null;
        await applyOnce(next.items, next.verify);
        next = again;
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

async function applyOnce(items: ReminderItem[], verify: boolean) {
  let map = loadMap();
  const now = Date.now();
  if (verify) {
    const pending = await pendingNotificationIds();
    if (pending) {
      const live = new Set(pending);
      // Anything the OS lost (e.g. after a reboot) is forgotten so the plan schedules it again.
      map = Object.fromEntries(Object.entries(map).filter(([, e]) => e.at <= now || live.has(e.nid)));
    }
  }
  const plan = planReminders({ items, now, leadMinutes: loadLeadMinutes(), map });
  if (plan.toCancel.length) await cancelNotifications(plan.toCancel.map((c) => c.nid));
  const result = { ...plan.nextMap };
  for (const n of plan.toSchedule) {
    const ok = await scheduleNotification({ id: n.nid, title: n.title, body: n.body, at: n.at });
    if (!ok) delete result[n.key];
  }
  saveMap(result);
}

/** Forget everything (e.g. on sign-out). */
export async function clearAllReminders(): Promise<void> {
  const map = loadMap();
  await cancelNotifications(Object.values(map).map((e) => e.nid));
  saveMap({});
}
