# Aula Foco Backend

**Documentation:** [English](backend.md) · [Español](../../backend/README.md)

> **Backend MVP:** persist, sign, deliver, and observe; never decide.

[![API](https://img.shields.io/badge/API-HTTP%20%2B%20WebSocket-0ea5e9?style=flat-square)](backend-api.md)
[![Runtime](https://img.shields.io/badge/runtime-Node.js%2022%2B-339933?style=flat-square&logo=node.js&logoColor=white)](operations.md)
[![Storage](https://img.shields.io/badge/storage-SQLite-003b57?style=flat-square)](architecture.md)

The backend is the HTTP and WebSocket service for the Aula Foco MVP. It stores
school data, creates signed rosters, signs time attestations, stores and
relays signed statements and commands, delivers them to connected student
devices, and receives status acknowledgements.

The backend does **not** decide whether a phone must be locked. That decision
belongs to [`core/`](../../core) and runs on the student device.

## Requirements and local development

- Node.js `>= 22.18` (uses `node:sqlite`)
- npm

```bash
npm install
npm run check
npm start
```

The server listens on `http://localhost:3000`. A new database creates the demo
school `escuela-demo` and classroom `aula-101`. Disable or replace demo
bootstrap before production.

## Configuration

| Variable | Default | Description |
|---|---:|---|
| `PORT` | `3000` | HTTP and WebSocket port. |
| `DB_PATH` | `./data/aulafoco.db` | Persistent SQLite file. |

## Data model

SQLite stores schools and prototype P-256 keys, students and devices, guardians
and signed rosters, classrooms and their members, the latest guardian
statements, received commands, and each device's latest acknowledgement.

Private keys are currently stored as JWK JSON in SQLite. This is suitable only
for controlled development. Production must use a KMS/HSM or dedicated signing
service and must not keep exportable private key material in the database.

## Integration flow

1. Create or select a school.
2. Enroll a student device and transfer the returned `qrData`.
3. Create a classroom and associate teachers and students.
4. Register guardian public keys; the backend creates the signed roster.
5. Request `POST /api/time-sync` for an `af-time+jws` attestation.
6. Relay guardian grants/revocations and teacher commands.
7. The device ingests tokens through `@aulafoco/core`.
8. The device reports its `Decision` through `/api/acks` or WebSocket.

See [`backend-api.md`](backend-api.md) for the complete API reference.

## Current MVP limitations

- No operator authentication or authorization.
- Open CORS (`*`).
- No rate limiting, quotas, pagination, or immutable audit log.
- Relay parses and classifies tokens but final signature, scope, sequence,
  session, and policy validation must run on the device.
- WebSocket `deviceId` identifies a connection but is not a credential.
- Automatic demo data bootstrap.
- No dedicated HTTP/WebSocket integration test suite yet.

Do not expose this service directly to the Internet until these issues are
addressed.
