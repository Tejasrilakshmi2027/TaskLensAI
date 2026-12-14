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

Set `GEMINI_API_KEY` in `backend\.env` only if you want Gemini-backed extraction. The key stays in the backend process and is never bundled into frontend code. Configure `GEMINI_MODEL` if needed.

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

- Tasks/preferences/reminder history: browser IndexedDB and localStorage.
- SQLite file: `backend\tasklens.db` by default.
- Uploaded images and OCR input remain in the browser; OCR text is sent to the configured TaskLens API only after the user requests task suggestions.

There is no sign-in or multi-user separation. The backend should be restricted to a trusted local network until authentication and authorization are added.

Do not expose the included backend publicly as-is. CORS only controls browser-origin access; it does not prevent direct API requests. A production deployment must add authentication and per-user data isolation, rate limits and quotas for AI endpoints, HTTPS, database backups, and monitoring. Keep `GEMINI_API_KEY` in the backend's secret manager or server environment only; never put it in a `VITE_*` variable or commit it. Revoke and replace any key that has been pasted into a chat, issue, or source file.

## Checks

```powershell
npm run build
npm run backend:test
```

PWA service worker and install prompts require localhost or HTTPS. Camera/microphone permissions are requested only after the user chooses the feature.
