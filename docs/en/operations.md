# Operations and Development

## Installation

The project requires Node.js `>= 22.18` and npm. The backend uses `node:sqlite`
and does not require `better-sqlite3` or a native compiler toolchain.

```bash
cd core
npm install
npm run check

cd ../backend
npm install
npm run check
```

## Run locally

Development, with file watching and fixed development keys (never with real
data):

```bash
cd backend
npm run dev
```

With real data, `npm start` requires `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY`
(32 bytes each in base64url, different from each other) and refuses to start
without them:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

See [`backend.md`](backend.md#configuration).

The backend creates the database directory if needed. Do not share one SQLite
file among independent writer processes without an explicit deployment plan.

## Smoke test

```bash
curl http://localhost:3000/health
curl http://localhost:3000/api/schools
curl -X POST http://localhost:3000/api/time-sync ^
  -H "Content-Type: application/json" ^
  -d "{\"schoolId\":\"escuela-demo\",\"nonce\":\"nonce-16-characters\"}"
```

PowerShell:

```powershell
Invoke-RestMethod -Method Post `
  -Uri http://localhost:3000/api/time-sync `
  -ContentType 'application/json' `
  -Body '{"schoolId":"escuela-demo","nonce":"nonce-16-characters"}'
```

## Persistence, environment, and pilot operations

Environment variables:

```text
AF_ENCRYPTION_KEY=<43 base64url characters>
AF_PEPPER_KEY=<43 base64url characters>
AF_ADMIN_TOKEN=<43 base64url characters, required outside --dev>
AF_REQUIRE_TLS=1       # rejects plain HTTP (426) except /health and sets HSTS
AF_TRUST_PROXY=1       # reads X-Forwarded-For only behind a trusted proxy
AF_LOG_JSON=1          # single-line structured JSON logs with requestId
AF_CORS_ORIGINS=https://portal.example.org
DB_PATH=./data/aulafoco.db
PORT=3000
```

Back up the keys separately from the database: without `AF_ENCRYPTION_KEY`, a
database backup is useless because the school keys are sealed.

### Encrypted backups (WAL-safe)

```bash
node scripts/backup-db.mjs backup ./data/aulafoco.db ./backups/af.enc "$AF_ENCRYPTION_KEY"
node scripts/backup-db.mjs verify ./backups/af.enc "$AF_ENCRYPTION_KEY"
node scripts/backup-db.mjs restore ./backups/af.enc ./data/aulafoco.restored.db "$AF_ENCRYPTION_KEY"
```

Uses `VACUUM INTO`, AES-256-GCM (`AFBK1`), SHA-256 integrity, and SQLite
`integrity_check`.

### Load test

```bash
node scripts/load-test.mjs --devices 1000
```

### HTTPS/WSS reverse proxy (Caddy example)

```caddyfile
aulafoco.example.org {
  reverse_proxy 127.0.0.1:3000
}
```

### Android APK: dev vs release

- `mobile/app.json` defaults `usesCleartextTraffic` to `false` (pilot/release
  HTTPS/WSS only).
- For LAN HTTP development builds only:
  `AF_ALLOW_CLEARTEXT=1 npx expo prebuild --platform android --clean --no-install`
  (`mobile/app.config.js`).
- For pilots, sign the release APK with your own keystore **outside the repo**
  (decision D5) and keep the same signing key across updates.

For file-backed databases, the backend enables `WAL` mode and `busy_timeout = 5000`.
The schema is created and migrated automatically on startup using `PRAGMA user_version`
(current version: `3`); schema changes must be tested on a copy and documented with the change.

## Updates

1. Stop the service.
2. Back up the database with `scripts/backup-db.mjs backup`.
3. Update the checkout and run `npm run install:all`.
4. Run `npm run check` and `npm test` at the repository root.
5. Start the service and check `/health` (`schemaVersion: 3`, `ok: true`).
6. Verify the audit chain via `GET /api/schools/:schoolId/audit`.

Do not update a production database without a rollback strategy. The MVP has no
reversible migrations or high availability.

## Troubleshooting

| Symptom | Checks |
|---|---|
| Does not start | `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY` (the message says which), Node version, `DB_PATH`, directory permissions, port usage. |
| `/health` does not respond | Process, `PORT`, firewall, startup logs. |
| School returns `404` | `schoolId` and `GET /api/schools`. |
| Token not delivered | Enrollment, WebSocket, student/classroom scope. |
| Client rejects token | `kid`, pinned key, type, signature, canonical JSON, scope. |
| Missing acknowledgement | WebSocket close code (`4001` key not enrolled, `4002` message outside the schema, `4003` challenge not answered) and device state. |

## Minimum observability

The MVP writes basic startup and error messages to stdout/stderr. Production
needs structured logs with request IDs, connection/token/latency metrics,
roster-change audit, alerts for signing/clock/delivery failures, and separate
health checks for process, SQLite, and signing capacity.

## Sensitive data

Never log private keys, enrollment QR contents, complete operational tokens, or
unnecessary personal data. Apply redaction and limited retention. The database
contains sensitive relationships between students, devices, classrooms, and
schools.
