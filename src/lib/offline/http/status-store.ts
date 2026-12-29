export interface FailedWrite {
  id: string;
  method: string;
  path: string;
  status: number;
  message: string;
  at: number;
}

export interface HttpOfflineStatus {
  online: boolean;
  /** Queued offline writes not yet confirmed by the server. */
  pending: number;
  /** Writes the server permanently rejected during replay (dropped from the queue). */
  failed: FailedWrite[];
  /** True while reads are being answered from the saved copy. */
  stale: boolean;
  replaying: boolean;
}

export class StatusStore {
  private snap: HttpOfflineStatus = { online: true, pending: 0, failed: [], stale: false, replaying: false };
  private listeners = new Set<() => void>();

  getSnapshot = (): HttpOfflineStatus => this.snap;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  set(patch: Partial<HttpOfflineStatus>) {
    const next = { ...this.snap, ...patch };
    const same = (Object.keys(next) as (keyof HttpOfflineStatus)[]).every((k) => next[k] === this.snap[k]);
    if (same) return;
    this.snap = next;
    this.listeners.forEach((l) => l());
  }
}
