# Test report

Verified against the current workspace.

| Check | Result |
|---|---|
| `npm run build` (TypeScript + Vite production build) | Pass |
| `npm run backend:test` | Pass: 22 automated tests |
| FastAPI task CRUD, sync-delete, duplicate-safe upserts, and stale-snapshot protection | Pass in API tests |
| AI key-header handling, local fallback, invalid/empty response handling, retry/rate-limit behavior | Pass in API tests |
| Extraction validation, explicit deadlines/times, UTC normalization, and unsupported priority/duration handling | Pass in API tests |
| Production preview, manifest, and service worker | Pass: HTTP 200 |
| Backend health and local extraction smoke test | Pass: health `ok`, Gemini disabled; extracted explicit time preserved, unsupported priority/duration left unset |
| Browser-side extraction fallback runtime check | Pass: explicit date/time preserved; unsupported priority/duration unset; non-actionable input produced no task |
| Browser camera/microphone permissions and OCR against a physical device/sample image | Not exercised in this environment |
| Android install prompt/offline behavior on a physical device | Not exercised in this environment |
| Gemini live request | Not tested; requires a backend `GEMINI_API_KEY` |

Automated tests do not replace browser/device QA. Browser speech recognition, device permission prompts, service-worker installability, and OCR accuracy depend on the target browser, secure origin, network, and image quality.
