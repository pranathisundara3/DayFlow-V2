# DayFlow native app (Tauri 2: Android + Windows)

The Next.js app is exported as a static site (`out/`) and wrapped by Tauri (`src-tauri/`).
`TAURI_BUILD=1` (set by `npm run build:native`) switches `next.config.mjs` to `output: 'export'`
and disables the PWA plugin. Normal `npm run dev` / `npm run build` are unchanged.

## Prerequisites
- Rust + the four Android rustup targets (done).
- `JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME` set (done; open a **new** terminal to pick them up).
- **Visual Studio C++ Build Tools** (needed to link Rust on Windows). From an **Administrator** terminal:
  ```
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
  ```
- WebView2 runtime (preinstalled on Windows 11).
- Android: USB debugging enabled on the phone (or an emulator from Android Studio).

## Commands (in order)
```
npm install
npm run tauri:dev               # Windows desktop window, uses the dev server on :9002
npm run tauri:android:init      # one-time: generates src-tauri/gen/android
npm run tauri:android:dev       # runs on a connected phone / emulator
npm run tauri:android:build     # release APK/AAB (needs a signing setup for store release)
npm run tauri:build             # Windows installer (.msi/.exe)
```
`tauri android` subcommands are: `init`, `dev`, `build`, `run`. The first Rust compile takes several minutes.
For Android dev, the phone must reach the dev server; if it can't, see `tauri android dev --help` (host option).

## Backend / API
The app reads `NEXT_PUBLIC_BACKEND_URL` (see `src/lib/api-client.ts`), default `http://localhost:3001/api`.
- **Android dev:** `adb reverse tcp:3001 tcp:3001`, then keep the default URL.
- **Deployed backend:** set `NEXT_PUBLIC_BACKEND_URL=https://your-host/api` when running `build:native`
  (it is inlined at build time), e.g. in `.env.production.local`.
- **CORS:** the backend must allow the Tauri origins `http://tauri.localhost` (Windows/Android) and
  `tauri://localhost` (macOS/iOS), with credentials if cookies are used.

### TODO (not implemented)
The refresh-token cookie (`SameSite=None; Secure`) is not reliable in the native webview.
Follow-up: store the refresh token in secure storage and send it in a header instead of a cookie.

## Troubleshooting
- `link.exe not found` / build-script errors: Build Tools missing or terminal opened before install; reinstall and open a new terminal.
- `JAVA_HOME`/`ANDROID_HOME`/`NDK_HOME` not found: open a new terminal; check with `echo $env:NDK_HOME`.
- Android device not listed: `adb devices`; accept the USB debugging prompt on the phone.
- Blank window / 404 in a release build: run `npm run build:native` and check that `out/<route>/index.html` exists.
- Network errors in the app: check backend URL, CORS origins above, and `adb reverse`.
- After changing `NEXT_PUBLIC_*` values, rebuild (they are baked in at build time).
- `next build` rewrites `public/sw.js` and `public/workbox-*.js` (web build only); don't commit those changes accidentally.
