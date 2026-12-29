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

const UNREACHABLE_MESSAGE = "Can't reach the server right now. Check your connection and try again. If the app has been idle it can take up to a minute to wake up.";
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_DELAY_MS = 2_500;

/** Turns a status code and the server's own message into something a person can act on. */
function friendlyMessage(status: number, serverMessage?: string): string {
  if (status === 502 || status === 503 || status === 504) return 'The server is waking up or busy. Please try again in a few seconds.';
  if (status === 429) return 'Too many attempts. Please wait a minute and try again.';
  if (status === 413) return 'That is too large to save.';
  if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
  if (status === 401 && (!serverMessage || serverMessage === 'Unauthorized')) return 'Your session has expired. Please sign in again.';
  return serverMessage || `Request failed with status ${status}`;
}

async function parseError(res: Response): Promise<never> {
  let serverMessage: string | undefined;
  try {
    const body = await res.json();
    if (body?.message) serverMessage = Array.isArray(body.message) ? body.message.join(', ') : String(body.message);
  } catch {
    // Response had no JSON body (e.g. a proxy error page); fall back to the friendly message for the status.
  }
  throw new ApiError(res.status, friendlyMessage(res.status, serverMessage));
}

// A TypeError (what fetch throws when it cannot connect) so callers, including the offline layer, still recognise it as a
// connectivity failure, but with words a person understands instead of "Failed to fetch".
function unreachableError(): TypeError {
  return new TypeError(UNREACHABLE_MESSAGE);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface FetchOptions {
  /** Abort and fail after this long (default for GETs only). A timeout on a write is ambiguous, so writes have none. */
  timeoutMs?: number;
  /** Retry once after a connection failure or 502/503/504 (a sleeping Render instance). Only for requests safe to repeat. */
  retry?: boolean;
}

/**
 * fetch with a generous timeout and one automatic retry, so a backend that is still waking up (30-60 s on free hosting)
 * does not surface as an immediate "Failed to fetch". The caller's own AbortSignal always wins.
 */
async function fetchWithRetry(url: string, init: RequestInit, opts: FetchOptions = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const idempotent = method === 'GET' || method === 'HEAD';
  const retry = opts.retry ?? idempotent;
  const timeoutMs = opts.timeoutMs ?? (idempotent ? REQUEST_TIMEOUT_MS : 0);
  const callerSignal = init.signal ?? undefined;

  for (let attempt = 0; ; attempt++) {
    const controller = timeoutMs > 0 ? new AbortController() : null;
    let timedOut = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    const onCallerAbort = () => controller?.abort();
    if (controller && callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
    try {
      const res = await fetch(url, controller ? { ...init, signal: controller.signal } : init);
      if (retry && attempt === 0 && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      return res;
    } catch (e) {
      if (callerSignal?.aborted) throw e; // the caller cancelled: not a connectivity problem
      const failed = timedOut || (e as { name?: string } | null)?.name === 'TypeError';
      if (!failed) throw e;
      if (retry && attempt === 0) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      throw unreachableError();
    } finally {
      if (timer) clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }
}

async function requestTokens(path: string, body?: unknown): Promise<string> {
  // Sign-in and guest start can safely be repeated; register could create the account twice, so it only gets the longer wait.
  const repeatable = path === '/auth/login' || path === '/auth/guest';
  const res = await fetchWithRetry(`${API_BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...nativeHeaders() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, { retry: repeatable, timeoutMs: repeatable ? 0 : undefined });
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

// Refresh tokens rotate (web cookie and native alike), so concurrent refreshes would revoke each other: share one call.
export function refreshSession(): Promise<string | null> {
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
    // Retried once on a connection failure (never reached the server) or while the host wakes up.
    const res = await fetchWithRetry(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { ...(sent ? { 'Content-Type': 'application/json', 'x-refresh-token': sent } : {}), ...nativeHeaders() },
      ...(sent ? { body: JSON.stringify({ refreshToken: sent }) } : {}),
    }, { retry: true, timeoutMs: 0 });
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
    await fetchWithRetry(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { ...(sent ? { 'Content-Type': 'application/json', 'x-refresh-token': sent } : {}), ...nativeHeaders() },
      ...(sent ? { body: JSON.stringify({ refreshToken: sent }) } : {}),
    }, { retry: false, timeoutMs: 10_000 });
  } catch {
    // Offline or server asleep: the local session is cleared below regardless.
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
  const res = await fetchWithRetry(`${API_BASE_URL}${path}`, {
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
