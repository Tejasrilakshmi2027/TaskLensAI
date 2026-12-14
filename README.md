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

The backend is a single-user/local demonstration service. It has no authentication or account isolation; do not expose it publicly as-is.

## Production readiness

The current backend is not production-ready for public or multi-user deployment. Before exposing it, add authentication and per-user authorization/isolation, API and AI rate limits, secure secret management, HTTPS, and operational monitoring. CORS is not an authentication boundary. See [SETUP.md](./SETUP.md) for deployment constraints.

## Run

See [SETUP.md](./SETUP.md) for install, configuration, and run instructions. Use separate terminals for `npm run backend:dev` and `npm run dev`.

## Documentation

- [Architecture](./ARCHITECTURE.md)
- [API endpoints](./API.md)
- [QA report](./TEST_REPORT.md)
- [Five-minute demo](./DEMO_SCRIPT.md)
