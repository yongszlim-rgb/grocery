# Phase 1.2 change log

Implemented in this package:

- First Owner setup form and one-time server-side Owner creation.
- Login, logout, current-session lookup and authenticated dashboard state.
- PBKDF2-HMAC-SHA-256 password hashing with per-password random salts.
- Random session tokens; only SHA-256 token hashes are stored in D1.
- HttpOnly, SameSite=Lax session cookie with seven-day expiry and Secure on HTTPS.
- Same-origin checks for authentication POST requests.
- Failed-login throttling (8 failures per username/IP key in 15 minutes).
- Audit events for Owner setup, login and logout.
- Exported `requireAuth` and `requireOwner` middleware for future business APIs.
- Migration `0002_auth_security.sql` for login-attempt tracking.

## Local verification still required

The SQL migrations were executed successfully against SQLite in-memory, and TypeScript/TSX syntax transpilation passed. A full `npm run build` and `npm run typecheck` could not be run in this build environment because project npm dependencies were not installed. Run the commands in the project workspace after `npm install`.
