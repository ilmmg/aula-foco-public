# Backend API

Local base URL: `http://localhost:3000`

All responses are JSON. IDs must match
`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Tokens are compact JWS strings.

> **Security:** the MVP has no authentication. Do not publish administration
> endpoints to the Internet.

## Health

### `GET /health`

```json
{
  "ok": true,
  "timestamp": 1730000000000,
  "service": "aulafoco-backend"
}
```

## Schools

### `GET /api/schools`

Returns `{ "ok": true, "schools": [{ "id": "...", "name": "..." }] }`.

### `POST /api/schools`

Body:

```json
{ "id": "school-1", "name": "School 1" }
```

Creates a school and its prototype P-256 key pairs. Existing schools are
preserved.

### `GET /api/schools/:id`

Returns the name, public JWKs, and `schoolKid`/`timeKid`. Private keys are never
part of the response.

## Enrollment

### `POST /api/enroll`

```json
{
  "schoolId": "escuela-demo",
  "studentId": "student-001",
  "name": "Test student",
  "deviceId": "device-001"
}
```

Returns an `Enrollment` object and serialized `qrData` containing the school
and time-authority public keys. This QR flow is a prototype; production needs
authenticated in-person enrollment.

## Guardian rosters

### `POST /api/schools/:schoolId/students/:studentId/guardians`

```json
{
  "gid": "guardian-001",
  "name": "Test guardian",
  "status": "active",
  "publicJwk": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." }
}
```

Registers or updates a guardian, creates a school-signed
`af-guardians+jws`, and broadcasts it to the connected student device.

### `GET /api/schools/:schoolId/students/:studentId/roster`

Returns `{ "ok": true, "token": "<af-guardians+jws>" }`.

## Classrooms

### `GET /api/schools/:schoolId/classrooms`

Lists `{ classroom_id, name, version }`.

### `POST /api/schools/:schoolId/classrooms`

```json
{ "classroomId": "classroom-101", "name": "Grade 5 A" }
```

### `POST /api/schools/:schoolId/classrooms/:classroomId/teachers`

```json
{
  "tid": "teacher-001",
  "name": "Test teacher",
  "publicJwk": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." }
}
```

### `POST /api/schools/:schoolId/classrooms/:classroomId/students`

```json
{ "studentId": "student-001" }
```

Teacher and student changes create and broadcast a new
`af-classroom+jws` roster.

### `GET /api/schools/:schoolId/classrooms/:classroomId/roster`

Returns the latest signed classroom token.

### `GET /api/schools/:schoolId/classrooms/:classroomId/status`

Returns the latest known acknowledgements for classroom members:

```json
{
  "ok": true,
  "acks": [{
    "student_id": "student-001",
    "student_name": "Test student",
    "device_id": "device-001",
    "locked": 1,
    "reason": "LOCKED",
    "locked_until": 1730003600000,
    "quality": "synced",
    "updated_at": 1730000000000
  }]
}
```

## Time

### `POST /api/time-sync`

```json
{ "schoolId": "escuela-demo", "nonce": "nonce-16-characters" }
```

`nonce` is optional but must follow the protocol's 16–128 character rule.
Response:

```json
{ "ok": true, "token": "<af-time+jws>", "t": 1730000000000 }
```

The client must verify the token using the enrollment-pinned `timeKey` and
must not trust an unsigned `t`.

## Signed-message relay

Each endpoint accepts `{ "token": "..." }`, parses the compact JWS, stores it,
and broadcasts it:

| Endpoint | Expected type | Delivery scope |
|---|---|---|
| `POST /api/grants` | `af-grant+jws` | Student from `schoolId`/`studentId`. |
| `POST /api/revocations` | `af-revoke+jws` | Student from `schoolId`/`studentId`. |
| `POST /api/commands` | `af-cmd+jws` | Students in `classroomId`. |

The relay does not replace `core.ingest`. Devices must reject invalid
signatures, scope, sequence, session, or policy.

## Acknowledgements

### `POST /api/acks`

```json
{
  "deviceId": "device-001",
  "studentId": "student-001",
  "locked": true,
  "reason": "LOCKED",
  "lockedUntil": 1730003600000,
  "quality": "synced"
}
```

The backend keeps the latest acknowledgement per device.

## WebSocket

Connect with:

```text
ws://localhost:3000/ws?deviceId=device-001
```

The device must be enrolled. Close codes:

| Code | Reason |
|---:|---|
| `4000` | Missing `deviceId`. |
| `4001` | Device is not enrolled. |

Server messages:

```json
{ "type": "sync", "tokens": ["<jws>", "<jws>"] }
```

```json
{ "type": "token", "token": "<jws>" }
```

Client messages:

```json
{
  "type": "ack",
  "locked": false,
  "reason": "NO_SESSION",
  "lockedUntil": null,
  "quality": "synced"
}
```

```json
{ "type": "ping" }
```

The server replies with `{ "type": "pong", "t": 1730000000000 }`.
`deviceId` currently associates a connection but does not authenticate it.

## Errors

Errors use:

```json
{ "ok": false, "error": "human-readable description" }
```

Typical statuses are `400` for invalid input, `404` for missing resources, and
`500` for unhandled failures. A stable machine-readable error catalog is still
needed before external clients are published.
