import { HttpOfflineLayer, type NetFn } from './layer';
import { openHttpStore } from './storage';
import { httpOfflineStatus } from './status';
import { rawApiFetch, ApiError } from '@/lib/api-client';

export { useHttpOfflineStatus, httpOfflineStatus } from './status';
export type { HttpOfflineStatus, FailedWrite } from './status';

const KILL_KEY = 'dayflow-offline-http';
const hasWindow = () => typeof window !== 'undefined';
const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
const enabled = () => {
  if (!hasWindow()) return false;
  try {
    return window.localStorage.getItem(KILL_KEY) !== 'off';
  } catch {
    return true;
  }
};

let layer: HttpOfflineLayer | null = null;
let wired = false;

function getLayer(): HttpOfflineLayer {
  if (!layer) {
    layer = new HttpOfflineLayer({
      openStore: openHttpStore,
      request: (path, init) => rawApiFetch(path, init),
      isOnline,
      enabled,
      status: httpOfflineStatus,
      makeError: (status, message) => new ApiError(status, message),
      onSynced: () => window.dispatchEvent(new CustomEvent('dayflow:http-synced')),
    });
  }
  return layer;
}

function wire(l: HttpOfflineLayer) {
  if (wired || !hasWindow()) return;
  wired = true;
  const kick = (force: boolean) => {
    httpOfflineStatus.set({ online: isOnline() });
    void l.replay({ force });
  };
  window.addEventListener('online', () => kick(true));
  window.addEventListener('offline', () => httpOfflineStatus.set({ online: false }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') kick(false);
  });
  window.setInterval(() => {
    if (isOnline() && l.getOutbox().length) kick(false);
  }, 20_000);
}

/** Called with the signed-in user's id (null on logout: replay stops, saved data stays on the device). */
export function setHttpOfflineUser(uid: string | null): void {
  if (!hasWindow()) return;
  const l = getLayer();
  wire(l);
  void l.setUser(uid).then(() => {
    if (uid) void l.replay({ force: true });
  });
}

/** Seam used by apiFetch. Passthrough on the server, when disabled, signed out, or for non-allow-listed paths. */
export function offlineHttp<T>(path: string, init: RequestInit, net: NetFn): Promise<T> {
  if (!hasWindow() || !layer) return net(path, init);
  return layer.handle<T>(path, init, net);
}

export async function retryFailedWrites(): Promise<void> {
  await layer?.replay({ force: true });
}

export function clearFailedWrites(): Promise<void> {
  return layer?.clearFailed() ?? Promise.resolve();
}
