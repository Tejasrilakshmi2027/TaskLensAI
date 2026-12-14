# API

Base URL in development: `http://127.0.0.1:8000`. OpenAPI/Swagger: `/docs`.

## Health

`GET /api/health`

Returns service status and whether a Gemini key is configured; it never returns the key.

## Tasks

- `GET /api/tasks` — list persisted tasks.
- `POST /api/tasks` — create/upsert one validated task.
- `PUT /api/tasks/{task_id}` — update a task; path/body IDs must match.
- `DELETE /api/tasks/{task_id}` — delete one task.
- `POST /api/tasks/sync` — idempotently upsert a batch and apply `deletedIds` tombstones.

Task data includes title, description, category, priority, optional due date/time, reminder, estimated minutes, scheduled start/end, dependencies, completion state, source, and timestamps.

## AI

- `POST /api/ai/extract-tasks` — body: `{ "text": "...", "source": "voice|ocr|manual", "timezone": "Area/City" }`. Returns reviewable suggestions, explicit-deadline flags, provider name, and warnings. Priority and duration are `null` when unsupported by the input; the reviewer must choose a priority before saving and can add a duration for planning.
- `POST /api/ai/summarize` — body: `{ "text": "..." }`.
- `POST /api/ai/prioritize` — body: `{ "tasks": [...] }`. Returns an ordering and its deterministic reasoning.
- `POST /api/ai/insights` — body: `{ "tasks": [...], "timezone": "Area/City" }`. Generates a grounded insight from aggregate task activity; returns `provider: "local"` when Gemini is not configured.

When Gemini is unavailable, extraction returns `provider: "local"` and a warning; the fallback does not claim to be AI, create tasks from non-actionable text, invent priorities, or assign a deadline unless it recognizes a supported explicit date expression.

## Production constraints

This API currently has no authentication, per-user isolation, or rate limiting. Its CORS allowlist is not authorization. Do not expose it publicly until those controls and HTTPS are configured. AI endpoints accept bounded text/task payloads, but upstream Gemini usage is not quota-limited by this service.
