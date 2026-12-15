# TaskLens AI

Turn everyday information into actionable work.

TaskLens is a mobile-first React application with local-first task storage, a FastAPI/SQLite service, optional Gemini task extraction, in-browser OCR, speech capture, planning, and installable PWA support.

## What works

- Task create, edit, complete, delete, search, category filtering, and sorting.
- IndexedDB task storage and best-effort synchronization with the optional API.
- Camera capture and image upload; OCR runs in the browser with Tesseract.js.
- Web Speech recognition where supported, with an editable manual text fallback.
- Reviewable task suggestions from Gemini when configured, otherwise explicit local deterministic suggestions.
- Daily planning based on saved working hours, task duration, dependency order, lunch, and existing scheduled blocks.
- Local reminders while the app is open, a notification center, real task-data charts, and browser notification permission handling.
- Service worker app-shell caching and offline access after the app has been opened online.

The backend uses email/password accounts, server-side SQLite sessions, and per-account task ownership. Authentication uses HttpOnly cookies and a CSRF header; IndexedDB tasks and browser preferences are also namespaced by account. See [SECURITY.md](./SECURITY.md) for deployment requirements and remaining limitations.

## Production readiness

The backend now includes authentication and per-user authorization, but this project is not independently audited or production-certified. Before public deployment, add AI usage quotas, secure secret management, HTTPS, durable backups, and operational monitoring. CORS is not an authentication boundary. See [SECURITY.md](./SECURITY.md) for deployment constraints.

## Run

Install dependencies and configure local environment:

```powershell
npm install
python -m pip install -r backend\requirements.txt
Copy-Item backend\.env.example backend\.env
Copy-Item .env.example .env
npm run backend:migrate
```

In separate terminals, start the services:

```powershell
npm run backend:dev
npm run dev
```

Open the Vite URL and register an account. See [SETUP.md](./SETUP.md) for more detail.

## Authentication and configuration

The backend validates passwords, stores salted scrypt hashes, issues seven-day server-side sessions through HttpOnly SameSite cookies, and requires a CSRF header for state-changing requests. Each task is owned by the account in the validated session; browser tasks, tombstones, and preferences are namespaced by account. Client-supplied user IDs are never used for authorization.

Configure these values in `backend\.env`:

| Variable | Purpose |
| --- | --- |
| `DATABASE_PATH` | SQLite file path; defaults to `./tasklens.db` under `backend\`. |
| `ALLOWED_ORIGINS` | Comma-separated exact frontend origins. |
| `COOKIE_SECURE` | Set `true` behind HTTPS; the example sets `false` for local HTTP only. |
| `GEMINI_API_KEY` | Optional backend-only Gemini key. |
| `GEMINI_MODEL` | Optional Gemini model name. |
| `AI_TIMEOUT_SECONDS` | Gemini request timeout, clamped to 1-60 seconds. |

Set `VITE_API_BASE_URL` in the root `.env` only when the frontend needs a direct backend URL; never put secrets in `VITE_*` variables.

## Database migrations

Run `npm run backend:migrate` before startup. The same idempotent migrations run when FastAPI starts. Existing server tasks without an owner remain unassigned and hidden rather than being attached to the first user.

## Test

```powershell
npm run build
npm run backend:test
```

## Security limitations

Authentication throttling is IP-based and there are no AI usage quotas, email verification, password recovery, MFA, or independent security audit. A reload while offline cannot validate a server-side session; an already-open authenticated session continues local task work. Production needs HTTPS, `COOKIE_SECURE=true`, tight CORS origins, database backups, monitoring, and deployment-specific review. See [SECURITY.md](./SECURITY.md).

## Documentation

- [Architecture](./ARCHITECTURE.md)
- [API endpoints](./API.md)
- [QA report](./TEST_REPORT.md)
- [Five-minute demo](./DEMO_SCRIPT.md)
