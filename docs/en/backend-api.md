# Backend API

**Documentation:** [Español](../api-backend.md) · [English](backend-api.md)

Local base URL: `http://localhost:3000`

All HTTP responses are JSON. IDs must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`.
Tokens are compact JWS strings carried as opaque values.

## Who authenticates, and how

| Actor | Credential | Routes |
|---|---|---|
| Student phone | Its own P-256 key pair; answers a signed challenge when opening the WebSocket | `POST /api/enroll`, `/ws` |
| Guardian | Their registered ES256 key pair; session via signed challenge | `POST /api/grants`, `POST /api/revocations` |
| Teacher | Their registered ES256 key pair; session via signed challenge | `POST /api/commands`, `GET …/status` |
| School (administration) | `AF_ADMIN_TOKEN` (instance) or `schoolId`-scoped ES256 `role: "admin"` session (open in `--dev` without token) | Creating schools, students, classrooms, guardians, teachers, admins, tickets, and audit reads |

> **Security:** outside `--dev`, the server requires `AF_ADMIN_TOKEN` on
> startup and rejects unauthenticated administration requests (`401` / `403`).
> In production, always serve behind HTTPS/WSS (`AF_REQUIRE_TLS=1`).

## No personal data

The server stores no names, emails, phone numbers, ID documents, or locations.
Create requests that include `name`, `email`, `phone`, `dni`, `address`, or
other personal fields get `400`. Students are identified by a pseudonym
(`s` + 22 characters); display names live only in the school's, teacher's, or
guardian's browser, in a local alias file.

## Health

### `GET /health`

```json
{
  "ok": true,
  "timestamp": 1730000000000,
  "service": "aulafoco-backend",
  "schemaVersion": 3,
  "connectedDevices": 0,
  "adminAuthEnabled": true,
  "tlsRequired": true
}
```

Returns `503` if the SQLite check fails.

## Schools

### `GET /api/schools`

```json
{ "ok": true, "schools": [{ "id": "escuela-demo", "name": "Escuela N° 1 Demo" }] }
```

### `POST /api/schools`

Requires `Authorization: Bearer <AF_ADMIN_TOKEN>` outside `--dev`. Body:
`{ "id": "escuela-1", "name": "Escuela 1" }`. Returns the school and its
public keys; an existing school is kept. The school name is an institutional
label, not personal data.

### `GET /api/schools/:id`

Returns the name, public JWKs, and `schoolKid`/`timeKid`. Never exposes private
keys, which are also sealed in the database with `AF_ENCRYPTION_KEY`.

## School administration and audit log

Requires `Authorization: Bearer <AF_ADMIN_TOKEN>` or an ES256 `role: "admin"`
session bound to the matching `:schoolId` (another `schoolId` gets `403`).

### `GET /api/schools/:schoolId/admins`

```json
{
  "ok": true,
  "admins": [{ "adminId": "adm-1", "status": "active", "publicJwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" }, "createdAt": 1730000000000 }]
}
```

### `POST /api/schools/:schoolId/admins`

Body: `{ "adminId": "adm-1", "publicJwk": { … }, "status": "active" }`.
Registers or updates a school administrator (`active` | `suspended`) and records
`admin.register` in the audit log.

### `GET /api/schools/:schoolId/audit?limit=50`

Returns the latest events from the SHA-256 hash-chained audit log (`limit`
between `1` and `500`, without PII or raw tokens) and overall chain status:

```json
{
  "ok": true,
  "chain": { "valid": true, "total": 11, "brokenAtSeq": null },
  "entries": [{
    "seq": 11,
    "schoolId": "escuela-demo",
    "actorRole": "teacher",
    "actorId": "docente-1",
    "action": "relay.command",
    "targetId": "cmd-1",
    "payloadHash": "…",
    "prevHash": "…",
    "entryHash": "…",
    "createdAt": 1730000000000
  }]
}
```

## Students and enrollment

### `POST /api/schools/:schoolId/students`

Creates a student from the school's internal ID (file number, roll number):

```json
{ "internalId": "legajo 1234" }
```

```json
{ "ok": true, "studentId": "sY3M_dmjdvIcfcDkr2cbSlg", "deviceEnrolled": false }
```

`studentId = "s" + base64url(HMAC-SHA256(AF_PEPPER_KEY, schoolId ‖ 0x00 ‖ internalId))`,
truncated to 22 characters. The internal ID is used to compute it and then
discarded. Idempotent: the same internal ID yields the same pseudonym.

### `GET /api/schools/:schoolId/students`

```json
{ "ok": true, "students": [{ "studentId": "s…", "deviceEnrolled": true }] }
```

### `POST /api/schools/:schoolId/students/:studentId/enrollment-tickets`

Issues a single-use ticket, valid for 15 minutes, for the in-person QR code. It
invalidates the student's previous unused tickets.

```json
{
  "ok": true,
  "ticket": "<32 base64url characters>",
  "expiresAt": 1730000900000,
  "qrData": "{\"v\":1,\"schoolId\":\"escuela-demo\",\"studentId\":\"s…\",\"ticket\":\"…\"}"
}
```

### `POST /api/enroll`

The phone generates its P-256 key pair (in production, non-exportable in
Android Keystore or the Secure Enclave) and sends the public key with a proof of
possession:

```json
{
  "schoolId": "escuela-demo",
  "studentId": "s…",
  "ticket": "<from the QR code>",
  "deviceKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },
  "proof": "<ES256 r||s signature, base64url, of af-enroll:v1:<schoolId>:<studentId>:<ticket>>"
}
```

```json
{
  "ok": true,
  "enrollment": {
    "deviceId": "<RFC 7638 thumbprint of deviceKey>",
    "studentId": "s…",
    "schoolId": "escuela-demo",
    "schoolKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },
    "timeKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" }
  }
}
```

- `deviceId` is the key's thumbprint: identity comes from the key.
- A student has **one** device. Using a new ticket replaces the previous key,
  which is revoked, and its WebSocket connection is closed with `4004`.
- A second phone without a new ticket gets `403`.

| Status | Reason |
|---:|---|
| `400` | Missing, invalid, or unsupported fields. |
| `403` | Invalid proof of possession, or an invalid, expired, or used ticket. |
| `404` | Unknown school. |
| `409` | The key is already enrolled for another student. |

## Guardians

### `POST /api/schools/:schoolId/students/:studentId/guardians`

```json
{ "gid": "tutor-001", "status": "active", "publicJwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" } }
```

Registers or updates the guardian, signs a new guardian roster with the school
key, and pushes it to the connected phone. No name: the `gid` must be opaque.

### `GET /api/schools/:schoolId/students/:studentId/roster`

```json
{ "ok": true, "token": "<af-guardians+jws>" }
```

## Classrooms

### `GET /api/schools/:schoolId/classrooms`

Lists `{ classroom_id, name, version }`. The classroom name is an institutional
label.

### `POST /api/schools/:schoolId/classrooms`

Body: `{ "classroomId": "aula-101", "name": "5to Grado A" }`.

### `POST /api/schools/:schoolId/classrooms/:classroomId/teachers`

Body: `{ "tid": "docente-001", "publicJwk": { … } }`. No name.

### `POST /api/schools/:schoolId/classrooms/:classroomId/students`

Body: `{ "studentId": "s…" }`.

### `GET /api/schools/:schoolId/classrooms/:classroomId/roster`

Returns the latest signed classroom token.

### `GET /api/schools/:schoolId/classrooms/:classroomId/status`

Requires a session of a **teacher of that classroom** (`Authorization: Bearer …`).
Includes server-side heartbeat evaluation (`noSignalThresholdMs = 120000`).

```json
{
  "ok": true,
  "sessionActive": true,
  "noSignalThresholdMs": 120000,
  "acks": [{
    "studentId": "s…",
    "deviceEnrolled": true,
    "locked": true,
    "reason": "LOCKED",
    "lockedUntil": 1730003600000,
    "quality": "synced",
    "updatedAt": 1730000000000,
    "connected": true,
    "lastSeenAt": 1730000000000,
    "signal": "active",
    "noSignal": false
  }]
}
```

`locked` is `null` until the phone sends its first acknowledgement. `signal` is
`"active"`, `"no_signal"` (enrolled with no ack or WS activity for > 2 min), or
`"unenrolled"`.

## Guardian, teacher, and admin sessions

### `POST /api/auth/challenge`

```json
{ "ok": true, "challengeId": "…", "nonce": "…", "expiresAt": 1730000060000 }
```

The challenge is valid for 60 seconds and can be used once.

### `POST /api/auth/login`

```json
{
  "challengeId": "…",
  "role": "guardian",
  "schoolId": "escuela-demo",
  "scopeId": "<studentId for a guardian, classroomId for a teacher, schoolId for an admin>",
  "subjectId": "<gid, tid, or adminId>",
  "sig": "<ES256 r||s signature of af-operator-auth:v1:<nonce>:<role>:<schoolId>:<scopeId>:<subjectId>>"
}
```

```json
{ "ok": true, "token": "<43 characters>", "expiresAt": 1730043200000 }
```

The signature is verified with the guardian's, teacher's, or school admin's
registered key. An unknown operator and a bad signature get the same
`403 Credenciales inválidas`. Sessions last 12 hours, are bound to role, school,
scope, and subject, and the server stores only the token's hash.

## Time

### `POST /api/time-sync`

```json
{ "schoolId": "escuela-demo", "nonce": "nonce-16-caracteres" }
```

`schoolId` is required. `nonce` is optional but must be 16 to 128 characters
allowed by the protocol. Response:

```json
{ "ok": true, "token": "<af-time+jws>", "t": 1730000000000 }
```

The client verifies the JWS with the pinned time key and never trusts the
unsigned `t`.

## Signed-message relay

These take `{ "token": "…" }` and a session of the stated role. Before storing
and pushing, the relay checks that:

1. the token is a valid JWS of the expected type and its payload passes the
   core schema;
2. the token's issuer (`gid` or `tid`, school, and scope) matches the session;
3. the signature matches that guardian's or teacher's registered key.

| Endpoint | Session | Type | Pushed to |
|---|---|---|---|
| `POST /api/grants` | Guardian of the student | `af-grant+jws` | The student's phone |
| `POST /api/revocations` | Guardian of the student | `af-revoke+jws` | The student's phone |
| `POST /api/commands` | Teacher of the classroom | `af-cmd+jws` | The classroom's phones |

The relay does not replace final validation by `core.ingest` on the phone:
sequences, windows, sessions, and the clock are decided by the device.

## WebSocket

```text
ws://localhost:3000/ws
```

No URL parameters: a `deviceId` in the URL no longer identifies anything.

### Opening

1. The server sends `{ "type": "challenge", "v": 1, "nonce": "…" }`.
2. Within 10 seconds, the phone answers:

   ```json
   { "type": "auth", "deviceId": "<its key thumbprint>", "sig": "<ES256 r||s signature of af-ws-auth:v1:<nonce>>" }
   ```

3. If the signature matches an enrolled key, the server sends the initial sync.
   A new connection for the same student closes the previous one with `4005`.

### Closed schema

| Direction | Messages |
|---|---|
| Server → phone | `challenge`, `sync { tokens }`, `token { token }`, `pong { t }` |
| Phone → server | `auth { deviceId, sig }`, `ack { locked, reason, lockedUntil, quality }`, `ping` |

Each phone message is JSON text of at most 1 KB with exactly the keys of its
type:

```json
{ "type": "ack", "locked": true, "reason": "LOCKED", "lockedUntil": 1730003600000, "quality": "synced" }
```

- `reason`: the `decide()` reasons (`LOCKED`, `NO_TRUSTED_TIME`, `NO_SESSION`,
  `SESSION_PENDING`, `SESSION_EXPIRED`, `NO_GUARDIAN_ROSTER`,
  `NO_AUTHORIZATION`, `REVOKED_BY_GUARDIAN`, `OUTSIDE_AUTHORIZED_WINDOW`) or the
  platform ones (`ACCESSIBILITY_OFF`, `PLATFORM_AUTH_REVOKED`,
  `PROTECTION_DISABLED`).
- `quality`: `synced`, `lower-bound`, `wall-corroborated`, `degraded`, or `none`.
- `locked` is `true` if and only if `reason` is `LOCKED`, and only then is
  `lockedUntil` an integer; otherwise it is `null`.
- The acknowledgement carries no `studentId` or `deviceId`: identity comes from
  the authenticated key.

There are no free-form fields. The channel cannot carry screenshots,
keystrokes, files, or any other student data.

### Close codes

| Code | Reason |
|---:|---|
| `1009` | Message over 4 KB (transport cut-off). |
| `4001` | Bad challenge signature or key not enrolled. |
| `4002` | Message outside the schema: binary, over 1 KB, invalid JSON, extra key, value outside the set, or any message before `auth`. |
| `4003` | Challenge not answered in time. |
| `4004` | The device key was revoked by a re-enrollment. |
| `4005` | Replaced by another connection of the same device. |
| `4008` | Too many connections from the IP or too many messages. |

## Rate limits

In-memory token buckets (single process). Exceeding a limit returns `429` with
`Retry-After`.

| Scope | Burst | Refill |
|---|---:|---:|
| `/api/*` per IP | 120 | 2 per second |
| `/api/auth/*` per IP | 20 | 1 every 5 s |
| `/api/enroll` per IP | 10 | 1 every 10 s |
| Relay per guardian or teacher | 30 | 1 every 2 s |
| WebSocket connections per IP | 20 | 1 every 2 s |
| Messages per WebSocket connection | 20 | 1 per second |

The IP is the TCP peer's: behind a proxy, every client shares the proxy's IP
until a trusted header is configured.

## Errors

```json
{ "ok": false, "error": "human-readable description" }
```

Common codes: `400` invalid input (non-object body, invalid guardian `status`) or personal data, `401` no session, `403`
invalid session, signature, or ticket, `404` missing resource or route, `409` conflict
(key already assigned to another guardian/teacher/student, roster cap, or reused `cmdId`
with different content), `413` body over 128 KB, `429` rate limited. The API does not yet
have a stable machine-readable error catalogue; define one before publishing external clients.
