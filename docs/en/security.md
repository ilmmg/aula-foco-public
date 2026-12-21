# Security

## Scope

This document describes core guarantees and the actual MVP backend posture. It
is not a security certification or legal assessment.

## Core properties

- **Two keys:** no lock without valid guardian authorization and teacher command.
- **Trusted clock:** the system clock cannot advance the signed lower bound.
- **Anti-replay:** sequences, sessions, and ended-session records prevent stale
  commands from reactivating.
- **Scope:** teachers can act only on members of signed classroom rosters.
- **Revocation:** an active guardian opposition overrides authorization.
- **Kill switch:** session and guardian-window limits bound lock duration.

The exact behavior is specified in [`protocol-core.md`](protocol-core.md).

## Threat model

| Threat | Core control | MVP status |
|---|---|---|
| Student advances the clock | Monotonic bounds and signed attestation | Implemented in `core`. |
| Replay of an old unlock | Session IDs and ended-session records | Implemented in `core`. |
| Forged teacher command | ES256 and pinned keys | Implemented in `core`; the relay also verifies the signature. |
| Teacher from another classroom | Classroom roster and scope | Implemented in `core`. |
| School erases an opposition by key rotation | Sequence-preserved revocation | Implemented in `core`. |
| Phone impersonation | Device key and signed challenge | Implemented (Sprint 3). |
| Second phone for a student | Single-use in-person ticket | Implemented (Sprint 3). |
| Backend account compromise | Authentication and RBAC | Guardians, teachers, and admins via signed challenge + `AF_ADMIN_TOKEN` and `schoolId` isolation (Sprint 7). |
| Database theft | Zero personal data and sealed keys | Implemented (Sprint 3); encrypted backups (Sprint 7); KMS/HSM pending. |
| Endpoint abuse | Rate limiting and audit | Limits (Sprint 3) and hash-chained audit trail (Sprint 7). |
| Exfiltrating data over the phone channel | Closed WebSocket schema | Implemented (Sprint 3). |
| Modified/rooted/jailbroken client | Native protection and heartbeat | Server heartbeat and optional policy-free Device Admin (Sprint 6); root/integrity detection pending. |

## Cryptography

- ES256, ECDSA P-256 with SHA-256.
- 64-byte IEEE P1363 JWS signatures.
- `kid` is the RFC 7638 thumbprint of the public JWK.
- Signed JSON uses the protocol's canonical subset.
- Enrollment-pinned public keys are device verification anchors.

Do not use HS256, private keys inside the app, JWKs supplied by a token, or
issuer-negotiated algorithms.

## Backend posture (Sprints 3, 6, and 7)

### What is now in place

- **No personal data.** The database has no names, emails, phone numbers, ID
  documents, or locations; a test (`zero-pii.test.ts`) fails if such a column
  appears. Students are HMAC pseudonyms keyed with `AF_PEPPER_KEY`; the school's
  internal ID is used and discarded. Display names live only in the browser, in
  a local alias file.
- **Sealed private keys.** School and time keys are stored encrypted with
  AES-256-GCM (`AF_ENCRYPTION_KEY`), with associated data binding them to their
  school. Without `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY` the server refuses to
  start outside `--dev`.
- **Device identity.** One P-256 key pair per phone (Android Keystore in
  `mobile/`); identity is the key's thumbprint. Enrollment uses a single-use
  in-person ticket and a proof of possession; one device per student;
  re-enrollment revokes the previous key. The WebSocket opens with a signed
  challenge.
- **Guardians, teachers, and school administration.** Sessions via a challenge
  signed with a registered key, no passwords. Outside `--dev`, the server
  requires `AF_ADMIN_TOKEN` (instance master token) to create schools and
  register school admins; each school admin (`role: 'admin'`) is isolated to
  their `schoolId` (RBAC). The relay checks issuer, schema, and signature before
  forwarding.
- **Hash-chained audit log.** Creations, ticket issuances, enrollments, and
  relay events are appended to `audit_log` without PII or raw tokens, chained
  with SHA-256 and verifiable via `GET /api/schools/:schoolId/audit`.
- **Heartbeat and visible protection (Sprint 6).** The server marks `no_signal`
  (`> 2 min` without ack or WS activity) on `GET .../status`. On Android, the
  optional policy-free `AulaFocoDeviceAdminReceiver` detects deactivation and
  reports `PROTECTION_DISABLED`.
- **Closed channel and hardened transport.** The phone can only send `auth`,
  `ack`, and `ping` (exact keys, enums, ≤ 1 KB). In `mobile/app.json`,
  `usesCleartextTraffic` is `false` by default (opt-in via
  `AF_ALLOW_CLEARTEXT=1` in `app.config.js` for local dev). The backend supports
  `AF_REQUIRE_TLS=1` (HTTP `426` without HTTPS + `HSTS`), `AF_TRUST_PROXY=1`,
  `X-Frame-Options: DENY`, `Permissions-Policy`, `X-Request-Id`, and JSON logs
  (`AF_LOG_JSON=1`).
- **Rate and size limits** per IP, per operator, and per connection.
- **Versioned migrations** with `PRAGMA user_version` (schema v3), encrypted
  backup script (`scripts/backup-db.mjs`), and load test script
  (`scripts/load-test.mjs`).

### Risks still open

#### Secrets in the process

`AF_ENCRYPTION_KEY`, `AF_PEPPER_KEY`, and `AF_ADMIN_TOKEN` live in server
memory: whoever controls the process can open the school keys. Sealing protects
the database and its copies, not a compromised server. Move signing to KMS/HSM
before operating at scale.

#### Client integrity and real hardware validation

The Kotlin core and Android native module are complete, but physical testing on
Android 13–16 (Samsung/Xiaomi), root/tamper detection, and iOS support
(Sprints 4 and 5) remain open.

#### Residual privacy and legal review

Even without personal data, the database links pseudonyms, classrooms, and lock
status. Apply retention, deletion, consent, and jurisdiction-specific data
protection review.

## Production checklist

- [x] Device, guardian, and teacher authentication (Sprint 3).
- [x] School administration authentication (`AF_ADMIN_TOKEN` + ES256 `role: 'admin'`, Sprint 7).
- [x] RBAC and `schoolId` isolation for administration (Sprint 7).
- [x] Private keys sealed in the database (Sprint 3).
- [ ] KMS/HSM private-key storage and documented rotation.
- [x] Mandatory TLS/WSS enforcement (`AF_REQUIRE_TLS=1`, HSTS), security headers, CORS, and `usesCleartextTraffic: false` by default (Sprint 7). *(Still needs real HTTPS/WSS reverse-proxy deployment.)*
- [x] Rate and size limits (Sprint 3).
- [x] Hash-chained audit trail for roster and command changes (Sprint 7).
- [x] Encrypted backups with automated restore test (`scripts/backup-db.mjs`, Sprint 7).
- [x] Versioned database migrations (Sprint 3 / v3 in Sprint 7).
- [x] Complete relay validation (Sprint 3).
- [x] HTTP/WebSocket integration and E2E tests (Sprint 3 / PR #1 / Sprint 7).
- [x] Load test script (`scripts/load-test.mjs`, Sprint 7). *(Validate 1,000 connections on target hardware.)*
- [ ] Privacy, consent, and retention review.
- [x] Kotlin core port passing all vectors (Sprint 1). *(`core-swift`, Sprint 4, pending.)*
- [ ] Modified-app and root/jailbreak detection *(server heartbeat and optional Device Admin implemented in Sprint 6)*.
- [ ] Two-week classroom pilot, incident response procedures, and release APK signing outside the repo.

## Responsible disclosure

Do not publish keys, production tokens, databases, personal data, or exploitable
incident details in a public issue. Until a formal channel exists, preserve
minimal evidence and contact maintainers privately.
