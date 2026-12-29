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
- Android SDK Platform 37 (Gradle auto-installs it on first build; licenses must be accepted).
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

## Android build (verified on Windows)
```
npm run tauri:android:init                                              # once; generates src-tauri/gen/android
npx tauri android build --debug --target aarch64 --apk --ci             # debug APK, arm64 phones
npx tauri android build --target aarch64 --apk --ci                     # release (unsigned unless you set up signing)
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```
(The debug APK is ~376 MB because of unstripped debug symbols; release builds are far smaller. The Cactus engine
archive is downloaded by `cactus-sys` at build time.)
Flags: `--debug`, `--target aarch64|armv7|i686|x86_64`, `--apk`, `--aab`, `--split-per-abi`, `--ci`.
The first Gradle run downloads Gradle + Android dependencies (several minutes). `beforeBuildCommand`
runs `npm run build:native`, so the frontend must build.

### What was patched in `src-tauri/gen/android` (re-applied by hand if `tauri android init` is re-run)
- `app/src/main/AndroidManifest.xml`: `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `POST_NOTIFICATIONS`,
  `RECEIVE_BOOT_COMPLETED`, `SCHEDULE_EXACT_ALARM` (the notification plugin falls back to inexact alarms when the
  user has not granted it; `USE_EXACT_ALARM` is Play-restricted to alarm/calendar apps, so it is not used).
- Cleartext http (dev backend via `adb reverse tcp:3001 tcp:3001`) is already debug-only: the generated
  `build.gradle.kts` sets `usesCleartextTraffic=true` for the debug build type and `false` for release.
- `app/libcxx.gradle.kts` (+ one `apply(from = file("libcxx.gradle.kts"))` line in `app/build.gradle.kts`): copies
  `libc++_shared.so` from `NDK_HOME`/`ANDROID_NDK_HOME`/`ANDROID_HOME/ndk/*` into `jniLibs/<abi>` for the ABIs being
  built (needed by the Cactus engine). The tauri CLI also copies it; this is a safety net.
- Microphone in the WebView: no Kotlin change needed. wry's `RustWebChromeClient.onPermissionRequest` already grants
  `RESOURCE_AUDIO_CAPTURE` and requests the runtime `RECORD_AUDIO` permission when the page calls `getUserMedia`.

## On-device AI (Whistle speech, Needle 3 extraction, Mirage OCR)
- Android only. Cactus's Windows archives are llvm-mingw (gnullvm) builds that do not link with MSVC, so `cactus-sys`
  is an Android-only dependency; on Windows every `ondevice_*` command reports unavailable and the web layer falls back.
- Whistle languages: en, de, fr, es, it, nl, pl (others -> auto-detect). Audio must be 16 kHz mono 16-bit WAV, max 60 s.
- Models (downloaded from Hugging Face into `<app data>/models`): `whistle` 16.9 MB (`whistle.cact`), `needle3` 33.7 MB
  (`needle3.cact`, extraction), `mirage` 20.6 MB (`mirage.cact`, OCR). All sizes MiB. One global engine lock serialises every call.
- Extraction: `cactus_init(date fact, flat tool declarations)` then `cactus_complete(text)`; `function_calls` are mapped to
  `agenda/expense/note/water` actions (`src-tauri/src/extract.rs`). OCR: image decoded to RGB, `cactus_describe` with
  `{"sections":["text"]}`, lines sorted top to bottom (`src-tauri/src/ocr.rs`).
- **Not yet run on a device.** Only the pure helpers are unit tested and `cargo check --target aarch64-linux-android` passes.
  Mirage resizes to a 512 px canvas, so OCR of small print may be poor; Needle's exact output for these tools is unverified.
- `cargo test` (in `src-tauri`) runs the WAV / language / JSON / tool-call / image unit tests on the desktop target.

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
