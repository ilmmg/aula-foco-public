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
| Forged teacher command | ES256 and pinned keys | Core implemented; transport unauthenticated. |
| Teacher from another classroom | Classroom roster and scope | Implemented in `core`. |
| School erases an opposition by key rotation | Sequence-preserved revocation | Implemented in `core`. |
| Backend account compromise | Authentication and RBAC | Pending. |
| Database theft | Encryption and secret management | Pending. |
| Endpoint abuse | Rate limiting and audit | Pending. |
| Modified/rooted/jailbroken client | Native protection and heartbeat | Pending. |

## Cryptography

- ES256, ECDSA P-256 with SHA-256.
- 64-byte IEEE P1363 JWS signatures.
- `kid` is the RFC 7638 thumbprint of the public JWK.
- Signed JSON uses the protocol's canonical subset.
- Enrollment-pinned public keys are device verification anchors.

Do not use HS256, private keys inside the app, JWKs supplied by a token, or
issuer-negotiated algorithms.

## Critical MVP risks

### No authentication

School, enrollment, roster, relay, and acknowledgement endpoints do not
authenticate identity or permissions. Any network client could modify data or
submit tokens. The MVP is suitable only for localhost or an isolated
development network.

### Private keys in SQLite

`db.ts` stores school and time-authority private keys as JWK JSON. Anyone who
gets the file can sign rosters and attestations. Production must move signing
to KMS/HSM and keep only key references in the database.

### CORS and transport

CORS is open and development uses HTTP/WS without TLS. Production requires
HTTPS/WSS, an origin allowlist, security headers, and replay protection for
administrative sessions.

### WebSocket identity

`deviceId` is not a credential. Connections must authenticate with a rotating
device credential tied to the expected enrollment.

### Privacy

The database links schools, students, devices, classrooms, and lock status.
Apply data minimization, access control, retention, deletion, consent, and
jurisdiction-specific review.

## Production checklist

- [ ] Strong authentication for schools, guardians, teachers, and devices.
- [ ] RBAC and `schoolId` isolation.
- [ ] KMS/HSM private-key storage and documented rotation.
- [ ] Mandatory TLS/WSS and restricted CORS.
- [ ] Rate limiting, quotas, and abuse protection.
- [ ] Immutable audit trail for roster and command changes.
- [ ] Encrypted backups with tested restoration.
- [ ] Versioned database migrations.
- [ ] Complete relay validation or an explicit client-only validation policy.
- [ ] HTTP/WebSocket integration and load tests.
- [ ] Privacy, consent, and retention review.
- [ ] Swift/Kotlin core ports passing all vectors.
- [ ] Modified-app, root/jailbreak, and heartbeat detection.
- [ ] Incident response and device-revocation procedures.

## Responsible disclosure

Do not publish keys, production tokens, databases, personal data, or exploitable
incident details in a public issue. Until a formal channel exists, preserve
minimal evidence and contact maintainers privately.
