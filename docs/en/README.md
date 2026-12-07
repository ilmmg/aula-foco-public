<p align="center">
  <img src="../assets/logo.webp" alt="Aula Foco" width="420">
</p>

# Aula Foco

**Documentation:** [English](README.md) · [Español](../../README.md)

> **Educational control, consent first.**
>
> A BYOD system where locking requires guardian authorization, a teacher
> command, and a trusted clock at the same time.

[![Core checks](https://img.shields.io/badge/core-checks%20passing-2ea44f?style=flat-square&logo=github)](../../core)
[![Backend](https://img.shields.io/badge/backend-MVP-f59e0b?style=flat-square)](../../backend)
[![Protocol](https://img.shields.io/badge/protocol-v1%20draft-6366f1?style=flat-square)](protocol-core.md)
[![Docs](https://img.shields.io/badge/docs-EN%20%2B%20ES-0ea5e9?style=flat-square)](../README.md)

Aula Foco is a non-invasive educational parental-control system for BYOD
schools. A teacher can request a temporary classroom phone lock, but a
student device applies it only when both conditions hold:

1. a valid authorization from the student's guardians; and
2. a signed command from a teacher authorized for that classroom.

The decision is made locally on the student phone using a trusted clock. The
network distributes messages, synchronizes time, and carries acknowledgements;
it is not required to reevaluate a decision that has already been received.

> **Project status:** technical prototype / MVP. The core has conformance tests;
> the backend provides a working development and integration API. Do not deploy
> this system in a school until authentication, authorization, key management,
> auditing, privacy, and legal/operational review are complete.

## At a glance

| Decision core | Distribution | Experience |
|---|---|---|
| Pure, portable, tested TypeScript | Node.js + SQLite + HTTP/WebSocket | Web/PWA and evolving Android client |
| 60 tests and conformance vectors | Signed rosters and messages | Guardian, teacher, and student |

<p align="center">
  <a href="../README.md"><strong>Explore the documentation</strong></a>
  ·
  <a href="backend-api.md">API</a>
  ·
  <a href="security.md">Security</a>
  ·
  <a href="operations.md">Operations</a>
</p>

## Contents

| Path | Responsibility |
|---|---|
| [`core/`](../../core) | Portable decision engine: JWS, canonical JSON, trusted clock, authorizations, sessions, and lock decisions. |
| [`backend/`](../../backend) | Node.js service for schools: SQLite, time attestation, enrollment, rosters, relay, WebSocket, and acknowledgements. |
| [`web/`](../../web) | Web/PWA school administration, guardian signing, and teacher console. |
| [`mobile/`](../../mobile) | Student mobile application (Expo + Kotlin; iOS in Sprint 5) and native enforcement bridge. |
| [`protocol-core.md`](protocol-core.md) | Normative protocol specification. |
| [`architecture.md`](architecture.md) | Components, data flows, boundaries, and design decisions. |
| [`backend-api.md`](backend-api.md) | HTTP and WebSocket API reference. |
| [`operations.md`](operations.md) | Installation, configuration, operation, backups, and diagnostics. |
| [`security.md`](security.md) | Threat model, current controls, MVP risks, and production checklist. |
| [`implementation-plan.md`](implementation-plan.md) | Sprint plan: reference repositories, files, dependencies, and how modules connect. |

## Quick start

Requirements: Node.js `>= 22.18` and npm.

```bash
cd core
npm install
npm run check

cd ../backend
npm install
npm run check
npm run dev
```

The backend listens on `http://localhost:3000` by default and creates
`./data/aulafoco.db`. `npm run dev` uses fixed development keys and creates
`escuela-demo` and classroom `aula-101`. With real data use `npm start`, which
requires `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY`.

Check the service:

```bash
curl http://localhost:3000/health
```

## Architecture

```mermaid
flowchart LR
  G[👨‍👩‍👧 Guardian<br/>authorization] -->|ES256 JWS| B[(Backend)]
  T[👩‍🏫 Teacher<br/>command] -->|ES256 JWS| B
  S[🏫 School<br/>rosters] -->|ES256 JWS| B
  B -->|HTTP / WebSocket| D[📱 Student phone]
  B -->|signed time| D
  D --> C[@aulafoco/core]
  C -->|decide / plan| P[Native policy]
  P --> D
```

```text
Guardian ──signs authorization/revocation──┐
                                           │
Teacher ──signs lock/unlock command────────┼──> Backend ──HTTP/WS──> Student phone
                                           │                         │
School ──signs rosters────────────────────┘                         └─ local decision
                                                                      with @aulafoco/core
Backend ──signs time attestation─────────────────────────────────────┘
```

The backend stores and distributes signed messages, but it does not replace
the local decision engine. `core` is the reference implementation that future
Swift and Kotlin ports must reproduce.

> **Guiding rule:** the backend transports; the device verifies and decides.

## Component status

| Component | Status |
|---|---|
| Core protocol | Normative v1 draft documented. |
| `core/` TypeScript | Reference implementation and conformance tests. |
| `core-kotlin/` | Kotlin/JVM port: passes 100% of the vectors (Sprint 1). |
| Backend | No personal data, sealed keys, devices and operators authenticated by signature (Sprint 3). |
| Web/PWA | School enrollment, guardian signatures, and teacher console in progress. |
| Android client | Expo + Kotlin integration in progress. |
| Native iOS module | Pending: `FamilyControls`, `ManagedSettings`, `DeviceActivity`. |
| Native Android module | Sprint 2: code complete and the APK builds; physical-phone testing pending. |
| Backend authentication | Devices, guardians, and teachers: done. School administration: pending. |
| KMS/HSM key management | Required before production. |

## Security boundary

The core is designed to prevent clock advancement, stale-session replay,
cross-classroom commands, and blocking without valid guardian authorization.
The backend stores no personal data, seals private keys, and authenticates
phones, guardians, and teachers by signature. It does not yet authenticate
school administration, use KMS/HSM, enforce TLS, or keep immutable audit logs.
See [`security.md`](security.md) before exposing it beyond localhost.

## Contributing

1. Read the [core protocol](protocol-core.md) before changing decision rules.
2. Keep behavior portable; add tests and update vectors for core changes.
3. Run `npm run check` at the repository root (it also checks licenses). GitHub
   Actions CI runs it on every PR and every push to `master`.
4. Never commit private keys, real SQLite databases, personal data, or `.env`
   files.
5. Document API, protocol, persistence, and security changes.
6. If you copy third-party code, record it in
   [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) in the same PR.

## License

Aula Foco is distributed under the [Apache License 2.0](../../LICENSE). See also
[`NOTICE`](../../NOTICE) and [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md),
which records any third-party code copied into the repository.
