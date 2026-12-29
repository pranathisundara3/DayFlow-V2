import { useSyncExternalStore } from 'react';
import { StatusStore, type HttpOfflineStatus } from './status-store';

export type { HttpOfflineStatus, FailedWrite } from './status-store';

/** Shared status of the HTTP offline layer (queued writes, failed writes, stale reads). */
export const httpOfflineStatus = new StatusStore();

const SERVER: HttpOfflineStatus = { online: true, pending: 0, failed: [], stale: false, replaying: false };

export function useHttpOfflineStatus(): HttpOfflineStatus {
  return useSyncExternalStore(httpOfflineStatus.subscribe, httpOfflineStatus.getSnapshot, () => SERVER);
}
