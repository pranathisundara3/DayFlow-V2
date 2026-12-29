# Deploying DayFlow

Three pieces: **MongoDB Atlas** (database) → **backend API** (Docker image from `backend/Dockerfile`, e.g. Render) → **frontend** (Vercel) and the **Android app** (Tauri), both pointing at the API.

## 1. MongoDB Atlas
1. Create a cluster and a database user (least privilege: read/write on the `dayflow` database).
2. Copy the connection string and add the database name: `mongodb+srv://USER:PASS@cluster.xxxx.mongodb.net/dayflow?retryWrites=true&w=majority`.
3. **Network Access.** Do **not** use `0.0.0.0/0` in production. Allow only the IPs your API connects from:
   - Render: Dashboard → your service → **Connect → Outbound** lists the outbound IP ranges for your region; add those to the Atlas IP Access List (Render outbound IPs are shared per region and may change, so recheck after Render announces changes).
   - Fly.io / Railway: allocate a static egress IP (Fly: `fly ips allocate-egress`; Railway: static outbound IPs are a paid Pro feature) and allow-list it. If your provider can't give a stable IP, use Atlas private endpoints / VPC peering (paid cluster tiers) instead.
   - Use `0.0.0.0/0` only briefly for first-time debugging, then remove it.

## 2. Backend on Render
The repo contains a `render.yaml` Blueprint and `backend/Dockerfile`.
1. Push the repo to GitHub. In Render: **New → Blueprint**, select the repo. (Or **New → Web Service → Docker**, Dockerfile path `./backend/Dockerfile`, context `./backend`, health check path `/api/health`.)
2. Fill in the variables below. `render.yaml` generates `JWT_SECRET`, `JWT_REFRESH_SECRET`, `CRON_SECRET` for you; you provide `MONGODB_URI`, `FRONTEND_URL`, `PASSWORD_ENCRYPTION_KEY`.
3. Deploy. The app **refuses to start** in production if a secret is weak/placeholder or `FRONTEND_URL` is missing/localhost; the deploy log states which one.

### Environment variables
| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | yes | `production` (enables the strict checks; the Dockerfile sets it) |
| `MONGODB_URI` | yes | Atlas string incl. database name |
| `FRONTEND_URL` | yes | Public origin of the website, e.g. `https://dayflow.vercel.app`. Comma-separate several. No trailing slash. Used for CORS and password-reset links (first entry) |
| `JWT_SECRET` | yes | ≥ 32 chars |
| `JWT_REFRESH_SECRET` | yes | ≥ 32 chars, different from `JWT_SECRET` |
| `PASSWORD_ENCRYPTION_KEY` | yes | ≥ 32 chars. AES-256-GCM key for saved credentials. **Never change or lose it** or stored credentials become unreadable |
| `CRON_SECRET` | yes | ≥ 24 chars; bearer token for `/api/jobs/*` |
| `TRUST_PROXY` | yes on a host | `1` so rate limiting sees the real client IP |
| `PORT` | no | Default 3001; Render injects its own |
| `RESEND_API_KEY`, `MAIL_FROM_ADDRESS` | for reset emails | Without them reset emails are not sent |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | optional | Web push |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY` | optional | AI study companion / Ask my notes |
| `THROTTLE_LIMIT`, `THROTTLE_TTL_MS` | optional | Global limit, default 120 / 60 000 ms per IP |
| `THROTTLE_<LOGIN\|REGISTER\|RESET\|REFRESH\|FORGOT\|GUEST>_LIMIT` / `_TTL_MS` | optional | Defaults: login/register/reset 10 per min, refresh 30 per min, forgot-password 5 per 15 min, guest 20 per hour |
| `BODY_LIMIT`, `PROFILE_BODY_LIMIT` | optional | JSON body limit (default `256kb`); `PATCH /api/users/me` (profile photo) `5mb` |
| `MONGODB_MAX_POOL_SIZE`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS`, … | optional | Defaults 10 / 5000 ms |

Rate limiting is in-memory per instance: run a single instance, or the limits apply per instance.

### Scheduled jobs (reminders)
The API does not schedule itself. Call these every few minutes/hourly from a Render Cron Job or any scheduler:
```bash
curl -X POST https://YOUR-API/api/jobs/send-reminders -H "Authorization: Bearer $CRON_SECRET"
curl -X POST https://YOUR-API/api/jobs/water-check    -H "Authorization: Bearer $CRON_SECRET"
```
Note the water check uses the server's clock (UTC on Render).

### Fly.io / Railway
Both build `backend/Dockerfile` (Fly: `fly launch --dockerfile backend/Dockerfile` from the repo root, then set secrets with `fly secrets set KEY=value`, internal port 3001 and an HTTP check on `/api/health`; Railway: set the service root directory to `backend` and add the variables in the dashboard). Set `TRUST_PROXY=1` on both. Add the static egress IP to Atlas as described above.

## 3. Frontend on Vercel
1. Import the repo (root directory = repo root, framework Next.js).
2. Environment variables: `NEXT_PUBLIC_BACKEND_URL=https://YOUR-API/api` (note the `/api` suffix) and, if you use web push, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`.
3. Deploy, then set `FRONTEND_URL` on the API to the Vercel URL (and any custom domain) and redeploy/restart the API.

## 4. Android app
```bash
NEXT_PUBLIC_BACKEND_URL=https://YOUR-API/api npm run tauri:android:build
```
(PowerShell: `$env:NEXT_PUBLIC_BACKEND_URL="https://YOUR-API/api"; npm run tauri:android:build`). The URL is baked in at build time. See `docs/NATIVE.md` for the toolchain. **CORS:** the Tauri origins (`http://tauri.localhost`, `https://tauri.localhost`, `tauri://localhost`) are always allowed by the API; nothing to configure. The API must be HTTPS.

## 5. Post-deploy smoke test
```bash
API=https://YOUR-API/api
curl -i $API/health                      # 200 {"status":"ok",...}; no X-Powered-By header
curl -i $API/health/database             # 200 {"database":"connected"}
curl -i -X OPTIONS $API/auth/login -H "Origin: https://YOUR-SITE" \
  -H "Access-Control-Request-Method: POST"   # 204 + Access-Control-Allow-Origin: https://YOUR-SITE
curl -i -X OPTIONS $API/auth/login -H "Origin: http://tauri.localhost" \
  -H "Access-Control-Request-Method: POST"   # 204 + Access-Control-Allow-Origin: http://tauri.localhost
curl -s -X POST $API/auth/guest          # {"accessToken":"..."}
TOKEN=...                                # paste the accessToken
curl -s -H "Authorization: Bearer $TOKEN" $API/users/me    # guest profile
curl -i -X POST $API/jobs/water-check    # 401 without the secret
curl -i -X POST $API/jobs/water-check -H "Authorization: Bearer $CRON_SECRET"   # 200
for i in $(seq 12); do curl -s -o /dev/null -w "%{http_code} " -X POST $API/auth/login \
  -H 'content-type: application/json' -d '{"email":"x@y.zz","password":"wrong"}'; done   # ...401 then 429
```
Then open the Vercel site, sign in, add a task, and confirm it appears in the app on your phone.
