import { isNative } from './env';

// The native webview runs on a cross-site http origin, so the httpOnly refresh cookie is never stored.
// Native clients identify themselves with `x-client: native` and keep the rotated refresh token here instead.
// TODO(secure-storage): move the refresh token into the OS keystore (Android Keystore / Windows Credential
// Manager) instead of localStorage.
const REFRESH_KEY = 'dayflow-native-refresh';
const LAST_USER_KEY = 'dayflow-last-user';

export function nativeHeaders(): Record<string, string> {
  return isNative() ? { 'x-client': 'native' } : {};
}

export function getStoredRefresh(): string | null {
  if (!isNative()) return null;
  try {
    return localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

export function setStoredRefresh(token: string | null | undefined): void {
  if (!isNative()) return;
  try {
    if (token) localStorage.setItem(REFRESH_KEY, token);
    else localStorage.removeItem(REFRESH_KEY);
  } catch {
    // Storage unavailable: the user simply has to sign in again next launch.
  }
}

/** Last signed-in profile, so the app can open offline. Holds no secrets. */
export function getLastUser<T>(): T | null {
  try {
    const raw = localStorage.getItem(LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function setLastUser(user: unknown | null): void {
  if (!isNative()) return;
  try {
    if (user) localStorage.setItem(LAST_USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(LAST_USER_KEY);
  } catch {
    // ignore
  }
}
