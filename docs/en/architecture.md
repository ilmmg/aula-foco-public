# Aula Foco Architecture

## Goal

Aula Foco separates **message distribution** from the **lock decision**. The
server helps devices receive current information, while the student phone
keeps the public keys it needs and makes decisions without an active network.

## Components

### Core (`core/`)

Pure, portable reference implementation:

- `jws.ts`, `jwk.ts`, `base64url.ts`, `canonical-json.ts`: closed cryptographic
  profile;
- `schema.ts`: structural validation;
- `clock.ts`: trusted clock and tamper detection;
- `authorization.ts`: authorization/revocation union and intersection;
- `engine.ts`: ingestion, sessions, decisions, and planning;
- `test/`: unit, scenario, and adversarial property tests;
- `vectors/`: conformance vectors for Swift and Kotlin ports.

Functions receive state and inputs and return new state. The native platform
persists state and supplies `Env`.

### Backend (`backend/`)

Integration service:

- `src/index.ts`: HTTP composition, routes, and WebSocket startup;
- `src/db.ts`: SQLite schema and persistence operations;
- `src/keys.ts`: P-256 key generation/loading and signing;
- `src/routes/`: administration, relay, and acknowledgement endpoints;
- `src/ws.ts`: device connections and real-time delivery.

### Future clients

- **Guardian:** signs grants and revocations with an OS-protected private key.
- **Teacher:** signs `lock`/`unlock` commands for a classroom.
- **Student:** receives tokens, runs `core`, applies native policy, and reports
  acknowledgements.

## Data flows

### Enrollment

1. The backend identifies a school and its public keys.
2. `POST /api/enroll` registers the student and device.
3. The response contains `Enrollment` and `qrData`.
4. In-person enrollment pins the school and time-authority public keys on the
   device.

### Guardian roster

1. An operator registers each guardian public JWK.
2. The backend creates a `GuardianRosterPayload`.
3. The school signs it with its P-256 key.
4. It is delivered through WebSocket or HTTP.
5. `core.ingest` verifies signature, scope, and version.

### Classroom roster

Classroom membership changes create a new school-signed
`af-classroom+jws` version and broadcast it to affected students.

### Trusted time

The device creates a nonce, requests `/api/time-sync`, and receives a signed
`{ v: 1, t, nonce }`. `core.beginTimeSync` and `core.ingest` update `[lo, hi]`;
decisions never trust an unverified network wall clock.

### Lock command

The teacher signs `af-cmd+jws`, the backend stores and broadcasts it, and the
student validates signer, classroom, session, timing, and policy locally.
`core.decide` combines the command with guardian authorization before native
enforcement. The device then sends an acknowledgement.

## Trust contract

| Item | Authority | Verification |
|---|---|---|
| Guardian roster | School | Enrollment-pinned `schoolKey`. |
| Classroom roster | School | Enrollment-pinned `schoolKey`. |
| Grant/revocation | Guardian | Current roster JWK. |
| Command | Teacher | Classroom roster JWK. |
| Time | Backend/time authority | Enrollment-pinned `timeKey`. |

The backend transports messages; clients must not trust a message merely because
the server delivered it.

## Persistence and consistency

SQLite constraints prevent basic duplicates. Rosters and statements are kept as
the latest known signed tokens. Complete device state does not live in the
backend; the client reconstructs it by ingesting tokens.

On WebSocket connection, the device receives the guardian roster, relevant
classroom rosters, guardian statements, and recent commands. Later updates are
sent as individual tokens.

## Design decisions

- **ES256/P-256:** compatible with Secure Enclave, StrongBox, and TEE.
- **Absolute UTC instants:** timezone changes cannot alter windows.
- **Session IDs:** an unlock ends exactly one session.
- **Local state:** decisions remain possible without a network.
- **SQLite:** simple for development; it requires protection or replacement for
  multi-school production operation.

## Current boundaries

Operator authentication, school-level authorization, device revocation,
guaranteed cursor-based delivery, observability, high availability, and external
key management are not implemented assumptions; they are hardening work for a
later stage.
