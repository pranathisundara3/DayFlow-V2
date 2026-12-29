# DayFlow

**DayFlow** is a personal life-management app — tasks, expenses, habits, notes, a daily planner, notifications, and a password manager, all in one place.

It's a full-stack project: a **Next.js** frontend and a separate **NestJS + MongoDB** backend that the frontend talks to over a REST API. The backend was built from scratch to replace an earlier Firebase-based version of this app (Firebase Auth, Firestore, Firebase Storage) — see [Migration notes](#migration-notes-from-firebase) below.

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [API Overview](#api-overview)
- [Documentation](#documentation)
- [Known Limitations](#known-limitations)
- [Migration Notes (from Firebase)](#migration-notes-from-firebase)

## Features

- **Auth** — email/password sign-up & sign-in, guest (passwordless) accounts, forgot/reset password by email
- **Tasks** — a daily to-do list with priorities
- **Expenses** — income/expense tracking with categories and a monthly budget
- **Habits** — a habit tracker with a built-in Gym Tracker (workout plan, protein/food logging, progressive-overload tracking)
- **Notes** — text and checklist notes
- **Daily Planner** — a weekly schedule editor
- **Notifications** — in-app reminders, plus optional browser Web Push notifications
- **Password Manager** — stores login credentials per site/service
- **Profile & Settings** — username/avatar, theme, and account security
- **Today dashboard** — week strip, natural-language quick add ("dentist tue 4pm"), and My day, Goals, Sleep, Water, Mood and Money cards that can be hidden from the Me page
- **Study** — focus timer with pause/resume, subjects with planned hours, topics and mastery levels, time vs syllabus progress, heatmap and streaks, spaced-repetition revision, exams, and an AI companion (explain, summarize, quiz)
- **Journal, Goals, Health, My year** — daily journal, goals with milestones, daily health logs, a yearly activity grid
- **Ask my notes** — retrieval-augmented answers from your notes, journal, study notes and goals: chunks are embedded with Gemini, stored and searched on the device, and the best matches are sent to an AI that cites its sources
- **Capture** — turn typed, spoken or photographed text into proposals (agenda, expense, note) that you confirm
- **Themes** — nine colour themes (including an animated Blossom theme)
- **Offline-first** — agenda is a local-first store that syncs; all other pages read from a cache and queue changes while offline
- **Native app** — Tauri 2 build for Android (and Windows) with native reminders and a native login flow

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), React, TypeScript, Tailwind CSS, shadcn/ui |
| Backend | NestJS 11, TypeScript |
| Database | MongoDB (via Mongoose) |
| Auth | JWT (access + refresh tokens), bcrypt password hashing |
| Email | [Resend](https://resend.com) (password-reset emails) |
| Push | Web Push API (VAPID) |
| PWA | `@ducanh2912/next-pwa` |
| Native | Tauri 2 (Rust): Android first, Windows; static export of the Next.js app |
| AI | Gemini and Groq (free tiers) with automatic fallback, optional Anthropic; embeddings via Gemini |
| On-device | Cactus engine (Whistle speech-to-text on Android); other on-device models in progress |

## Architecture

```
Browser
  │
  ▼
Next.js frontend (src/app/**)
  │  calls
  ▼
src/lib/api-client.ts        — fetch wrapper, attaches JWT + refresh cookie
  │  REST calls (JSON) over HTTP
  ▼
NestJS backend (backend/src/**)
  │  Controllers → Services → Mongoose Models
  ▼
MongoDB Atlas
```

The frontend and backend are two independent Node.js projects/processes, each with its own `package.json`. The frontend never talks to MongoDB directly — everything goes through the backend's REST API.

## Project Structure

```
.
├── src/                      # Next.js frontend
│   ├── app/                  # Pages (App Router) — dashboard, expenses, habits, notes, planner, etc.
│   ├── components/           # Shared UI components (AppLayout, shadcn/ui components)
│   ├── hooks/                # use-auth.tsx, use-toast.ts
│   └── lib/                  # api-client.ts (backend REST client), utils
├── backend/                  # NestJS API server
│   └── src/
│       ├── modules/          # One module per feature: auth, users, tasks, expenses,
│       │                     # habits, planner, notes, credentials, notifications,
│       │                     # push, jobs, health
│       └── common/           # Guards, decorators, exception filters
└── docs/                     # Project documentation
    └── DayFlow_Backend_Implementation_Guide.pdf
```

## Getting Started

### Prerequisites

- Node.js and npm
- A MongoDB connection string (e.g. a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster)
- (Optional, for password-reset emails) A [Resend](https://resend.com) API key

### 1. Clone and install

```bash
git clone https://github.com/pranathisundara3/DayFlow-V2.git
cd DayFlow-V2
npm install
cd backend && npm install && cd ..
```

### 2. Configure environment variables

Create `backend/.env` with your own values (see [Environment Variables](#environment-variables)). The required ones are:

```
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/dayflow?retryWrites=true&w=majority
JWT_SECRET=<long random string>
JWT_REFRESH_SECRET=<a different long random string>
CRON_SECRET=<long random string>
PASSWORD_ENCRYPTION_KEY=<long random string>   # encrypts Password Manager entries
FRONTEND_URL=http://localhost:9002
```

`.env` is git-ignored: never commit real keys. Create `.env.local` in the project root:

```
NEXT_PUBLIC_BACKEND_URL=http://localhost:3001/api
```

See [Environment Variables](#environment-variables) below for what each value is for.

### 3. Run the backend

```bash
cd backend
npm run start:dev     # or: npm run build && npm run start
```

Verify it's up: `curl http://localhost:3001/api/health/database` should return `{"status":"ok", ...}`.

### 4. Run the frontend

```bash
npm run dev
```

> The dev script runs `next dev --webpack`. Next.js 16 defaults to Turbopack, which conflicts with the webpack-based PWA plugin in `next.config.mjs`. Don't run `next build` while the dev server is running; they share the `.next` folder.

Open **http://localhost:9002**.

## Environment Variables

No real secret values are shown here.

### Backend (`backend/.env`)

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `FRONTEND_URL` | Used for CORS and to build password-reset links |
| `JWT_SECRET` / `JWT_REFRESH_SECRET` | Sign/verify access and refresh tokens (must be different) |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` | Token lifetimes (default `15m` / `30d`) |
| `CRON_SECRET` | Bearer secret required to call the `/api/jobs/*` endpoints |
| `RESEND_API_KEY` / `MAIL_FROM_ADDRESS` | Sending password-reset emails via Resend |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web Push delivery (optional — features degrade gracefully without them) |
| `GEMINI_API_KEY` / `GROQ_API_KEY` / `ANTHROPIC_API_KEY` | AI Study Companion (optional). Gemini and Groq have free tiers. If one provider is rate limited or down, the next configured one is used. `AI_PROVIDER` picks which goes first; `GEMINI_MODEL` / `GROQ_MODEL` / `ANTHROPIC_MODEL` override the model. |

### Frontend (`.env.local`)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_BACKEND_URL` | Base URL of the backend API |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Used when subscribing a browser to Web Push |

## API Overview

All backend routes are prefixed with `/api`. Every route except auth/health requires a JWT (`Authorization: Bearer <token>`), and every query is scoped to the authenticated user — one user can never read or modify another's data.

| Module | Base path | Examples |
|---|---|---|
| Auth | `/api/auth` | register, login, guest, refresh, logout, forgot-password, reset-password |
| Users | `/api/users` | `GET/PATCH /me` |
| Tasks | `/api/tasks` | full CRUD |
| Expenses | `/api/expenses` | transactions CRUD, budget get/set |
| Habits | `/api/habits` | habit list, gym tracker data, per-habit `POST`, `PATCH /:id`, `PATCH /:id/completions` |
| Planner | `/api/planner` | weekly schedule get/set |
| Notes | `/api/notes` | full CRUD |
| Credentials | `/api/credentials` | password manager entries CRUD |
| Notifications | `/api/notifications` | full CRUD |
| Agenda | `/api/agenda` | dated items for the Today page (quick add) |
| Journal | `/api/journal` | any number of entries per day: `GET`, `POST`, `PATCH /:id`, `DELETE /:id` |
| Health | `/api/health-logs` | daily sleep, steps, mood, food: `PUT` replaces, `PATCH /:date` merges |
| Goals | `/api/goals` | goals with milestones, full CRUD |
| Study | `/api/study` | sessions, `/subjects`, `/topics` (spaced revision at `/topics/:id/revise`), `/exams`, `/ai` |
| Sync | `/api/sync` | `POST /push`, `GET /pull?since=` generic last-write-wins sync (agenda) |
| Ask my notes | `/api/rag` | `POST /embed`, `POST /ask`, `GET /status` |
| Push | `/api/push` | subscription management |
| Jobs | `/api/jobs` | cron-triggered reminder/hydration push (secret-protected, not JWT) |

## Native app (Android / Windows)

The Tauri project lives in `src-tauri/`. See [`docs/NATIVE.md`](docs/NATIVE.md) for prerequisites, the commands to run on a phone, and the Android-specific patches. In short: install Rust and the Visual Studio C++ Build Tools, set `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME`, then `npm run tauri:android:init` and `npm run tauri:android:build -- --debug --target aarch64 --apk`. For development on a USB-connected phone, run `adb reverse tcp:3001 tcp:3001` so the app can reach the backend on your PC.

The on-device engine contract (speech, OCR, extraction) is in `src/lib/ondevice/NATIVE_CONTRACT.md`. Native speech currently exists only in the Android build because Cactus's Windows binaries do not link with the MSVC toolchain.

## Documentation

A full technical write-up of the backend — architecture, every module, the JWT/refresh-token flow, password reset, all endpoints, security decisions, bugs found during migration, and known limitations — is in [`docs/DayFlow_Backend_Implementation_Guide.pdf`](docs/DayFlow_Backend_Implementation_Guide.pdf).

## Known Limitations

- **Password Manager values are encrypted at rest** (AES-256-GCM, keyed by `PASSWORD_ENCRYPTION_KEY`). Losing or changing that key makes saved entries unreadable. Entries saved before encryption was added still load, and are encrypted the next time they are saved.
- **Push notifications require VAPID keys to be generated and set** — without them, subscribe/test/reminder jobs run successfully but deliver nothing.
- **Password-reset email delivery is sandboxed** on Resend until a custom sending domain is verified — it currently can only deliver to the developer's own verified address.
- **Offline support is partial:** the agenda is fully local-first; other pages work offline through a read cache and a write queue (some server-computed actions, login, account changes and all AI features need internet). It has been tested against a fake server, not yet at length on a device.
- **On-device models:** only Whistle speech-to-text is wired (Android). Whistle supports English, German, French, Spanish, Italian, Dutch and Polish, not Indian languages.
- **Native refresh token** is kept in app storage; moving it to the Android Keystore is still to do.
- **No automated test suite** — the backend was verified manually against a running instance during development.

See the PDF guide's final section for the complete list.

## Migration Notes (from Firebase)

This project originally used Firebase (Auth, Firestore, Storage, and Firebase Admin in a few Next.js API routes). It has since been fully migrated to the self-hosted NestJS + MongoDB backend in this repo — no Firebase SDKs, config, or dependencies remain. The full migration story (what was replaced, why, and the bugs found along the way) is covered in the [documentation PDF](docs/DayFlow_Backend_Implementation_Guide.pdf).
