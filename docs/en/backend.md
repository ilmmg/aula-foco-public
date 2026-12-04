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
npm test
npm run dev
```

`npm run dev` starts with `--dev`: if `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY`
are missing, it uses **fixed, public** development keys, allows CORS from
`http://localhost:5173`, and creates `escuela-demo` with classroom
`aula-101`. Never use it with real data.

### Production

`npm start` **refuses to start** without both keys. Generate each with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Keep them outside the repository (the deployment's secret manager) with a
backup: without `AF_ENCRYPTION_KEY` the school keys cannot be opened, and
without `AF_PEPPER_KEY` the same student would get a different pseudonym.

## Configuration

| Variable | Default | Description |
|---|---:|---|
| `AF_ENCRYPTION_KEY` | — (required) | 32 bytes, base64url. Seals private keys in the database (AES-256-GCM). |
| `AF_PEPPER_KEY` | — (required) | 32 bytes, base64url, different from the above. Derives pseudonyms (HMAC-SHA256). |
| `AF_CORS_ORIGINS` | none | Comma-separated allowed origins. Empty: no CORS (same origin or proxy). |
| `PORT` | `3000` | HTTP and WebSocket port. |
| `DB_PATH` | `./data/aulafoco.db` | SQLite file. A single process writes to it. |

## Data model

SQLite holds, **with no personal data**:

- schools, with their private keys sealed;
- students (pseudonym) and the public key of their single device;
- enrollment tickets (hash only) and operator sessions (hash only);
- guardians and teachers (opaque ID and public key) and the signed rosters;
- classrooms, latest guardian statements, and received commands;
- the latest acknowledgement per student.

The schema is versioned with `PRAGMA user_version` (`src/migrate.ts`). On a
database from the previous MVP, migration `0002_zero_pii` deletes names, seals
private keys, and requires phones to re-enroll (they had no key before). Back up
the file before upgrading.

## Integration flow

1. Create or select a school.
2. Create the student from the school's internal ID; keep the display name only
   in the local alias file.
3. Issue an enrollment ticket and show it as an in-person QR code.
4. The phone generates its key, enrolls with the ticket, and opens the
   WebSocket by answering the challenge.
5. Create the classroom, register guardians and teachers with their public JWK,
   and add students to the classroom.
6. Guardians and teachers sign in with a signed challenge and send grants,
   revocations, and commands to the relay.
7. The phone ingests tokens with `@aulafoco/core` and sends its `Decision` as an
   `ack` over the WebSocket.

## Current MVP limitations

- School administration is unauthenticated.
- Private keys are sealed, but `AF_ENCRYPTION_KEY` lives in the process; KMS/HSM
  signing is planned for Sprint 7.
- Rate limits and challenges live in memory: single process only.
- No immutable audit trail or pagination.
- The current mobile app uses the old enrollment and does not work with this
  backend until Sprint 2.

Do not expose administration to the Internet until these are resolved.
