import { getStoredRefresh, nativeHeaders, setStoredRefresh } from '@/lib/native/auth-storage';
import { isNative } from '@/lib/native/env';
import { offlineHttp } from '@/lib/offline/http';

const API_BASE_URL = (process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3001/api').replace(/\/$/, '');

export interface ApiUser {
  id: string;
  email: string | null;
  username: string;
  phoneNumber: string | null;
  photoUrl: string | null;
  isAnonymous: boolean;
}

interface TokenResponse {
  accessToken: string;
  refreshToken?: string; // only returned to native clients (x-client: native)
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Fired on `window` when a request proves the signed-in session is no longer valid. */
export const SESSION_EXPIRED_EVENT = 'dayflow:session-expired';

let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

function setAccessToken(token: string | null) {
  accessToken = token;
}

async function parseError(res: Response): Promise<never> {
  let message = `Request failed with status ${res.status}`;
  try {
    const body = await res.json();
    if (body?.message) {
      message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    }
  } catch {
    // Response had no JSON body; fall back to the generic message above.
  }
  throw new ApiError(res.status, message);
}

async function requestTokens(path: string, body?: unknown): Promise<string> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...nativeHeaders() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) await parseError(res);
  const data: TokenResponse = await res.json();
  setAccessToken(data.accessToken);
  if (isNative()) setStoredRefresh(data.refreshToken);
  return data.accessToken;
}

export function login(email: string, password: string): Promise<string> {
  return requestTokens('/auth/login', { email, password });
}

export function register(email: string, password: string, username: string): Promise<string> {
  return requestTokens('/auth/register', { email, password, username });
}

export function guestLogin(): Promise<string> {
  return requestTokens('/auth/guest');
}

// Redeems the httpOnly refresh-token cookie for a new access token. Used to
// silently restore a session on load, and to recover from an expired access token.
let refreshInFlight: Promise<string | null> | null = null;

// Native refresh tokens rotate, so concurrent refreshes would revoke each other: share one call.
export function refreshSession(): Promise<string | null> {
  if (!isNative()) return doRefreshSession();
  if (!refreshInFlight) refreshInFlight = doRefreshSession().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

// True when the last refresh failed because the server could not be reached (offline, DNS, 5xx), as opposed to the
// server rejecting the session. Lets the app keep a signed-in user working offline instead of bouncing them to login.
let refreshUnreachable = false;

export function refreshWasUnreachable(): boolean {
  return refreshUnreachable;
}

async function doRefreshSession(): Promise<string | null> {
  const sent = getStoredRefresh();
  refreshUnreachable = false;
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { ...(sent ? { 'Content-Type': 'application/json', 'x-refresh-token': sent } : {}), ...nativeHeaders() },
      ...(sent ? { body: JSON.stringify({ refreshToken: sent }) } : {}),
    });
    if (!res.ok) {
      setAccessToken(null);
      refreshUnreachable = res.status >= 500;
      // Only a real rejection ends the native session (not a 5xx), and only if no newer token replaced ours.
      if (res.status === 401 && sent && getStoredRefresh() === sent) setStoredRefresh(null);
      return null;
    }
    const data: TokenResponse = await res.json();
    setAccessToken(data.accessToken);
    if (isNative()) setStoredRefresh(data.refreshToken);
    return data.accessToken;
  } catch {
    setAccessToken(null);
    refreshUnreachable = true;
    return null;
  }
}

export async function logout(): Promise<void> {
  try {
    const sent = getStoredRefresh();
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { ...(sent ? { 'Content-Type': 'application/json', 'x-refresh-token': sent } : {}), ...nativeHeaders() },
      ...(sent ? { body: JSON.stringify({ refreshToken: sent }) } : {}),
    });
  } finally {
    setStoredRefresh(null);
    setAccessToken(null);
  }
}

// Public entry point: goes through the offline HTTP layer (read cache + write queue), which is a passthrough for
// non-allow-listed paths, on the server, and when disabled. rawApiFetch is the plain network call.
export function apiFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  return offlineHttp<T>(path, init, (p, i) => rawApiFetch<T>(p, i, retry));
}

export async function rawApiFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...nativeHeaders(),
      ...init.headers,
    },
  });

  if (res.status === 401 && retry) {
    const refreshed = await refreshSession();
    if (refreshed) return rawApiFetch<T>(path, init, false);
    // The server really rejected the session (revoked, expired, signed out elsewhere): tell the app so it can send the
    // user back to sign in instead of leaving every card failing silently. Unreachable server != expired session.
    if (!refreshUnreachable && !path.startsWith('/auth/') && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
  }

  if (!res.ok) await parseError(res);
  return res.json();
}

export function fetchCurrentUser(): Promise<ApiUser> {
  return apiFetch<ApiUser>('/users/me');
}

export function requestPasswordReset(email: string): Promise<{ success: boolean }> {
  return apiFetch('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
}

export function resetPassword(token: string, newPassword: string): Promise<{ success: boolean }> {
  return apiFetch('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, newPassword }) });
}
