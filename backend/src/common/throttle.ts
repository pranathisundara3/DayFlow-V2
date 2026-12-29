// Rate-limit helpers. Values are read lazily (at request time) so that .env loaded by
// ConfigModule is honoured. Override with THROTTLE_<KEY>_LIMIT and THROTTLE_<KEY>_TTL_MS.
function num(name: string, fallback: number) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function limit(key: string, defaultLimit: number, defaultTtlMs: number) {
  return {
    limit: () => num(`THROTTLE_${key}_LIMIT`, defaultLimit),
    ttl: () => num(`THROTTLE_${key}_TTL_MS`, defaultTtlMs),
  };
}
