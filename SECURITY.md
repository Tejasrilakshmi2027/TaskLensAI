# Security

## Controls in this release

- Passwords are validated on the backend and stored as salted scrypt hashes. Plaintext passwords are never written to browser storage or logs.
- Authentication uses random opaque session tokens in HttpOnly cookies. SQLite stores only a SHA-256 token digest, the account ID, a CSRF token, and expiry. Sessions expire after seven days and logout revokes the active session.
- Cookies use `SameSite=Strict`, `Path=/api`, and `Secure` by default. `COOKIE_SECURE=false` is only for local HTTP development; production must use HTTPS and `COOKIE_SECURE=true`.
- State-changing authenticated requests require `X-CSRF-Token`. Browser requests include credentials. `ALLOWED_ORIGINS` is an explicit CORS allowlist with credentials enabled.
- Login is limited to 10 attempts per client IP per 15 minutes; registration to 5 per client IP per hour. Counts are persisted in SQLite and expired attempts are removed during use.
- Task table keys include the owning user ID. Reads, writes, sync tombstones, edits, and deletes always scope by the authenticated session user. Existing tasks from the previous schema are kept unowned and cannot be read or changed through user APIs.
- AI task analysis resolves IDs to records owned by the session user; it does not trust task fields submitted by the browser. Other AI routes also require authentication and bound request sizes.
- Browser tasks, deletion tombstones, and preferences are stored in account-specific namespaces. Signing out clears the in-memory task view; it does not erase the account's local offline data.
- API responses are marked `Cache-Control: no-store`. Gemini credentials remain server-side.

## Configuration and deployment

1. Keep `GEMINI_API_KEY` in a backend-only secret manager/environment. Never use a `VITE_*` secret.
2. Terminate TLS at a trusted reverse proxy and set `COOKIE_SECURE=true`. Do not deploy the example local-development value `COOKIE_SECURE=false`.
3. Configure `ALLOWED_ORIGINS` with only the exact trusted web origins. Prefer serving the API through the same site as the frontend so Strict cookies work.
4. Run `npm run backend:migrate` before serving traffic. Back up the SQLite database securely and test restores. Preserve file permissions for the database and its WAL files.
5. Use a single trusted proxy configuration. The rate limiter uses the direct ASGI client address and intentionally does not trust user-supplied forwarding headers.
6. Monitor authentication failures, database capacity, and upstream AI usage without logging request bodies, passwords, cookies, or CSRF tokens.

## Limitations

- Rate limiting is IP-based, uses a fixed window, and is not an account lockout, bot defense, or global AI quota. A multi-instance deployment needs a shared rate-limit store and explicit AI quotas.
- Password reset, email verification, MFA, account deletion, and session management/revocation across devices are not implemented.
- SQLite is intended for local/small deployments; production availability, backup, concurrency, and key management need operational design and review.
- There is no CSP/security-header policy or automated dependency vulnerability scanning configured here. Configure these at the hosting/reverse-proxy layer and keep dependencies current.
- SameSite=Strict cookies require a same-site frontend/API deployment; cross-site hosting needs a deliberate cookie/CSRF architecture change rather than loosening flags ad hoc.
- A reload while the API is unreachable cannot validate a server-side session, so the app stays at the sign-in gate until the API is reachable. An already-open authenticated app continues local task work offline.
- Legacy task data is intentionally not automatically claimed by the first account. Browser data is not encrypted at rest; users sharing an OS/browser profile must sign out and protect their device.
- This implementation has not received an independent security audit. Run tests and have deployment-specific controls reviewed before production exposure.
