# API

Base URL in development: `http://127.0.0.1:8000`. OpenAPI/Swagger: `/docs`.

## Health

`GET /api/health`

Returns service status and whether a Gemini key is configured; it never returns the key.

## Authentication

- `POST /api/auth/register` — body: `{ "name": "...", "email": "...", "password": "..." }`. Creates an account and starts a session.
- `POST /api/auth/login` — body: `{ "email": "...", "password": "..." }`. Starts a session with a generic invalid-credentials message.
- `GET /api/auth/session` — returns the signed-in profile and the session's CSRF token.
- `POST /api/auth/logout` — revokes the current server-side session and clears its cookie.

The session is an opaque HttpOnly cookie; send credentials with browser requests. Keep the returned CSRF token in memory and include it as `X-CSRF-Token` on every mutating API request. Passwords must be at least 12 characters. Sessions expire after seven days. Login is limited to 10 attempts per IP per 15 minutes; registration to 5 per IP per hour.

## Tasks

- `GET /api/tasks` — list tasks owned by the authenticated user.
- `POST /api/tasks` — create/upsert one validated task for the authenticated user.
- `PUT /api/tasks/{task_id}` — update an owned task; path/body IDs must match.
- `DELETE /api/tasks/{task_id}` — delete an owned task.
- `POST /api/tasks/sync` — idempotently upsert a batch and apply tombstones for the authenticated user only.

Task data includes title, description, category, priority, optional due date/time, reminder, estimated minutes, scheduled start/end, dependencies, completion state, source, and timestamps.

## AI

- `POST /api/ai/extract-tasks` — body: `{ "text": "...", "source": "voice|ocr|manual", "timezone": "Area/City" }`. Returns reviewable suggestions, explicit-deadline flags, provider name, and warnings. Priority and duration are `null` when unsupported by the input; the reviewer must choose a priority before saving and can add a duration for planning.
- `POST /api/ai/summarize` — body: `{ "text": "..." }`.
- `POST /api/ai/prioritize` — body: `{ "tasks": [...] }`. Returns an ordering and its deterministic reasoning.
- `POST /api/ai/insights` — body: `{ "tasks": [...], "timezone": "Area/City" }`. Generates a grounded insight from aggregate task activity; returns `provider: "local"` when Gemini is not configured.

When Gemini is unavailable, extraction returns `provider: "local"` and a warning; the fallback does not claim to be AI, create tasks from non-actionable text, invent priorities, or assign a deadline unless it recognizes a supported explicit date expression.

All task and AI endpoints require a session. `prioritize` and `insights` resolve task IDs against the current user's records; client-supplied task content is not trusted. Requests with another user's IDs receive not-found responses.

## Deployment constraints

The API uses credentialed CORS and exact origins configured with `ALLOWED_ORIGINS`; CORS is not an authorization boundary. Deploy frontend/API on the same site, use HTTPS, set `COOKIE_SECURE=true`, and maintain SQLite backups. Authentication rate limiting is per client IP and is stored in SQLite; AI endpoint quotas are not implemented. See [SECURITY.md](./SECURITY.md).
