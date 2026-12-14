# Architecture

## Frontend

- `src/App.tsx`: page navigation, global task state, local-first load/sync, reminders, and task CRUD coordination.
- `src/pages.tsx`: reusable task editor plus dashboard subpages, capture/OCR/speech review, planning, analytics, and settings.
- `src/storage.ts`: IndexedDB task store and deletion tombstones.
- `src/api.ts`: typed API client with a deterministic local extraction fallback that requires an actionable verb and preserves only explicit priority/date signals.
- `src/types.ts`: shared browser-side task contracts.
- `src/styles.css`: responsive warm-ivory design system and mobile navigation.
- `public/sw.js`, `public/manifest.webmanifest`, `public/icon.svg`: install/offline shell.

Task changes are written to IndexedDB first. When the API is reachable, the browser sends idempotent upserts and deletion tombstones, then merges newer server snapshots. Server upserts reject stale timestamps; local deletion tombstones are cleared only after acknowledgment.

## Backend

- `backend/app/main.py`: FastAPI endpoints, CORS allowlist, startup initialization, and request logging.
- `backend/app/models.py`: validated Pydantic task and AI request/response contracts.
- `backend/app/database.py`: SQLite initialization and parameterized task CRUD/upsert operations.
- `backend/app/ai_service.py`: Gemini REST calls with a timeout/retry, timezone-aware date handling, validation, and an explicitly labeled deterministic local fallback.

SQLite is initialized at service startup; the schema is deliberately small and does not require migrations yet. Gemini is accessed server-side using `GEMINI_API_KEY`.

## Important constraints

- The backend is single-user and unauthenticated.
- OCR runs locally using Tesseract.js; its language/worker assets may need an internet connection the first time.
- Web Speech recognition support and processing vary by browser/vendor. Editable typed input is always available.
- Browser notifications are checked only while TaskLens is open; this is not a push-notification service.
- The planner uses saved availability and explicit task estimates. It leaves tasks unscheduled when estimates are missing or capacity is unavailable.
