# Setup

## Requirements

- Node.js 20+ and npm.
- Python 3.11+ and pip.
- A modern browser. Camera and microphone access require HTTPS or localhost.
- Optional: a Google Gemini API key for hosted task extraction. No key is required to run the app.

## Install

From the project root:

```powershell
npm install
python -m pip install -r backend\requirements.txt
Copy-Item backend\.env.example backend\.env
Copy-Item .env.example .env
```

Set `GEMINI_API_KEY` in `backend\.env` only if you want Gemini-backed extraction. The key stays in the backend process and is never bundled into frontend code. Configure `GEMINI_MODEL` if needed. The copied backend example sets `COOKIE_SECURE=false` for local HTTP development; set it to `true` behind HTTPS in every deployed environment. `ALLOWED_ORIGINS` must contain the exact frontend origins.

## Database migration

From the project root:

```powershell
npm run backend:migrate
```

Migrations are idempotent and also run at backend startup. Existing single-user task rows are kept as unowned legacy rows and are not assigned to the first account. Existing browser-only tasks are migrated into a separate legacy IndexedDB namespace and are not shown to signed-in accounts.

## Start the services

Open two terminals at the project root:

```powershell
npm run backend:dev
```

```powershell
npm run dev
```

Vite proxies `/api` to `http://127.0.0.1:8000` during development. Open the URL printed by Vite. FastAPI's interactive docs are at `http://127.0.0.1:8000/docs`.

For a deployed frontend, set `VITE_API_BASE_URL` to the backend origin before building, or configure a same-origin reverse proxy. Set backend `ALLOWED_ORIGINS` to the exact frontend origins.

## Data locations

- Per-account tasks/tombstones: browser IndexedDB. Per-account preferences/reminder history: namespaced localStorage.
- User accounts, password hashes, sessions, and per-account task records: SQLite at `backend\tasklens.db` by default.
- Uploaded images and OCR input remain in the browser; OCR text is sent to the configured TaskLens API only after the user requests task suggestions.

Use HTTPS in production and keep the frontend and API on the same site so the Strict session cookie is sent. Set `COOKIE_SECURE=true` and an exact `ALLOWED_ORIGINS` list. CORS is not authorization. Keep `GEMINI_API_KEY` in a backend secret manager or server environment; never put it in a `VITE_*` variable or commit it. Revoke and replace any key pasted into source or a public issue.

Read [SECURITY.md](./SECURITY.md) for deployment precautions and limitations.

## Checks

```powershell
npm run build
npm run backend:test
```

PWA service worker and install prompts require localhost or HTTPS. Camera/microphone permissions are requested only after the user chooses the feature.
