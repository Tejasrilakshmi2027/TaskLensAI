# Architecture

## Frontend

- `src/App.tsx`: session gate, page navigation, account-scoped task state, local-first load/sync, reminders, and task CRUD coordination.
- `src/pages.tsx`: reusable task editor plus dashboard subpages, capture/OCR/speech review, planning, analytics, and settings.
- `src/storage.ts`: account-keyed IndexedDB task records/tombstones and account-prefixed browser preferences.
- `src/auth.tsx`: registration/login UI; session credentials remain in an HttpOnly cookie and CSRF tokens in memory.
- `src/api.ts`: typed cookie-authenticated API client and a deterministic local extraction fallback that preserves explicit signals.
- `src/types.ts`: shared browser-side task contracts.
- `src/styles.css`: responsive warm-ivory design system and mobile navigation.
- `public/sw.js`, `public/manifest.webmanifest`, `public/icon.svg`: install/offline shell.

Task changes are written to that account's IndexedDB namespace first. When the API is reachable, the browser sends idempotent upserts and account-scoped deletion tombstones, then merges newer server snapshots. Server upserts reject stale timestamps; tombstones are cleared only after acknowledgment. Existing anonymous browser tasks are retained in a non-account legacy namespace; they are never automatically assigned to a user.

## Backend

- `backend/app/main.py`: FastAPI auth/session endpoints, CSRF enforcement, protected routes, CORS allowlist, and request logging.
- `backend/app/auth.py`: salted scrypt password hashes and opaque session-token helpers.
- `backend/app/models.py`: validated Pydantic account, task, and AI request/response contracts.
- `backend/app/database.py`: SQLite schema migration, users/sessions, persistent auth throttling, and owner-scoped task operations.
- `backend/app/ai_service.py`: Gemini REST calls with a timeout/retry, timezone-aware date handling, validation, and an explicitly labeled deterministic local fallback.

SQLite migrations run at startup or explicitly through `npm run backend:migrate`. Older task rows without an owner remain unowned and invisible to every account. Gemini is accessed server-side using `GEMINI_API_KEY`.

## Important constraints

- Sessions last seven days and are stored server-side with only the session-token hash persisted. The browser cookie is HttpOnly, SameSite=Strict, and Secure by default; local development may explicitly set `COOKIE_SECURE=false`.
- All task and AI routes except health/auth endpoints require a valid session. Mutating requests also require a CSRF token header. AI analysis of tasks uses owned server-side records rather than trusting client-provided task contents.
- SQLite is suitable for the included local deployment. Production deployments need managed secret storage, HTTPS, durable backups, monitoring, and rate-limit/quota controls for expensive AI endpoints.
- OCR runs locally using Tesseract.js; its language/worker assets may need an internet connection the first time.
- Web Speech recognition support and processing vary by browser/vendor. Editable typed input is always available.
- Browser notifications are checked only while TaskLens is open; this is not a push-notification service.
- The planner uses saved availability and explicit task estimates. It leaves tasks unscheduled when estimates are missing or capacity is unavailable.
