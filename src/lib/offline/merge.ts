import type { OutboxEntry, SyncRecord } from './types';

/**
 * Next updatedAt for a local edit. Never goes backwards even if the device clock is behind a previous edit or behind
 * the newest server timestamp we have seen (clock skew), so a user's own later edit always wins over their earlier one.
 */
export function nextTimestamp(now: number, prevUpdatedAt: number | undefined, maxSeenUpdatedAt: number | undefined): number {
  return Math.max(now, (prevUpdatedAt ?? 0) + 1, (maxSeenUpdatedAt ?? 0) + 1);
}

export type RemoteDecision =
  /** Take the server copy; `dropOutbox` also discards the (now stale) pending local change. */
  | { apply: true; dropOutbox: boolean }
  | { apply: false };

/**
 * Pull merge rule, last-write-wins:
 *  - a server record is applied only if strictly newer than the local one;
 *  - a local record that still has an outbox entry is never clobbered by an older-or-equal server record
 *    (it will be pushed); if the server copy is strictly newer, the pending change would lose on the server
 *    anyway, so the server copy is applied and the pending entry dropped.
 */
export function decideRemote(local: SyncRecord | undefined, pending: OutboxEntry | undefined, remote: SyncRecord): RemoteDecision {
  if (!local) return { apply: true, dropOutbox: false };
  if (remote.updatedAt > local.updatedAt) return { apply: true, dropOutbox: !!pending };
  return { apply: false };
}

export function newId(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
