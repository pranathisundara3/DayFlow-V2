# Offline layers

## 1. Agenda sync (`sync-engine.ts`, `local-store.ts`, `collection.ts`)
Today's agenda is offline-first: records live in IndexedDB, edits are queued in an outbox and pushed/pulled via `/sync/*` (last-writer-wins).

## 2. HTTP offline layer (`http/`)
Makes every other page work offline without rewriting it. `apiFetch` (src/lib/api-client.ts) calls `offlineHttp(...)`; the plain network call is `rawApiFetch`.

- **Reads** (allow-listed GETs): network first; saved to IndexedDB (`dayflow-http-<uid>` / `responses`). On network failure, `navigator.onLine === false` or an 8 s timeout, the saved copy is returned and `status.stale` is set (badge: "Showing saved data").
- **Writes** (POST/PATCH/PUT/DELETE, allow-listed): if the network is unreachable, or the queue is non-empty (to keep order), the write is stored in `outbox`, applied to the cached GETs, and a simulated response is returned (`tmp_<uuid>` ids for creates). 4xx errors while online reach the page unchanged.
- **Replay**: on `online`, app start/sign-in, tab visible, and every 20 s while the queue is non-empty. Strictly in order, one at a time. A successful create maps `tmp_x -> realId` (persisted) and rewrites later queued paths/bodies and cached responses. Permanent 4xx drops the entry into `failed`; network/5xx/401/408/429 stop the run and retry with backoff (2 s doubling to 5 min). Cached GETs are revalidated afterwards and `dayflow:http-synced` is dispatched on `window`.
- **Coalescing**: PATCH/PUT to the same doc are merged; a PATCH to a not-yet-created doc is folded into its queued POST; DELETE of a never-synced `tmp_` doc removes its queued writes; DELETE drops earlier queued edits of the same doc.
- **Server-computed study rules** (`PATCH /study/topics/:id` with `completed`/`mastery`, `POST /study/topics/:id/revise`) are ported in `http/schedule.ts` so the simulated result matches the server.
- **Never cached/queued**: `/auth/*`, `/study/ai*`, `/rag/*`, `/sync/*`, `/jobs/*`, `/push/*`, `/health/database`, non-JSON bodies. `POST /habits/:id/completions` and other nested actions reject with "Needs an internet connection".
- **Status**: `useHttpOfflineStatus()` -> `{ online, pending, failed, stale, replaying }`; `<SyncBadge />` includes queued writes.
- **Lifecycle**: `setHttpOfflineUser(uid)` is called from `session.ts` (open/close). Logout stops replay but keeps the data. IndexedDB failure or quota errors degrade to memory.
- **Kill switch**: `localStorage['dayflow-offline-http'] = 'off'`. The layer is a passthrough on the server (no `window`).
