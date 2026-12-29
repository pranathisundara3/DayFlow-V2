const ALLOWED = /^\/(tasks|notes|habits|planner|expenses|journal|goals|health-logs|study|users\/me|notifications|credentials)(\/|$)/;
const NEVER = /^\/(auth|rag|sync|jobs|push|health\/database)(\/|$)|^\/study\/ai(\/|$)/;

export function splitPath(path: string): { pathname: string; query: string } {
  const i = path.indexOf('?');
  return i < 0 ? { pathname: path, query: '' } : { pathname: path.slice(0, i), query: path.slice(i + 1) };
}

export function isAllowedPath(path: string): boolean {
  const { pathname } = splitPath(path);
  return ALLOWED.test(pathname) && !NEVER.test(pathname);
}

/** Normalised path + sorted query, used as the cache key. */
export function cacheKey(path: string): string {
  const { pathname, query } = splitPath(path);
  if (!query) return pathname;
  const params = [...new URLSearchParams(query).entries()].sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const sp = new URLSearchParams();
  params.forEach(([k, v]) => sp.append(k, v));
  return `${pathname}?${sp.toString()}`;
}

export function dirname(pathname: string): string {
  const i = pathname.lastIndexOf('/');
  return i <= 0 ? '' : pathname.slice(0, i);
}

export function basename(pathname: string): string {
  return pathname.slice(pathname.lastIndexOf('/') + 1);
}

export const isTempId = (s: unknown): s is string => typeof s === 'string' && s.startsWith('tmp_');
