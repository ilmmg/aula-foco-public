# Core Decision Protocol — Aula Foco v1

**Status:** normative draft · **Reference implementation:** [`core/`](../../core)
· **Vectors:** [`core/vectors/conformance.json`](../../core/vectors/conformance.json)

This specification defines when a student's phone must be locked. Swift,
Kotlin, backend integrations, and future clients must preserve the behavior of
the TypeScript reference implementation. The terms MUST, MUST NOT, and MAY are
used in the RFC 2119 sense.

## 1. Decision in one line

A phone is locked only when both keys are present:

1. a signed guardian authorization whose current time is inside its windows and
   which is not opposed by another active guardian; and
2. a signed lock command from a teacher in the student's classroom.

The current time comes from a trusted clock that the student cannot advance.

## 2. Trust and threat model

The school verifies guardian identity before adding a key to a roster; the time
authority signs correct time; and the native layer protects the app from
tampering as far as the platform permits. The core does not protect against a
modified, rooted, or jailbroken operating system.

The student phone stores public keys only. School keys sign guardian and
classroom rosters; guardian keys sign grants and revocations; teacher keys sign
commands; the time authority signs time attestations.

## 3. Message profile

Messages are compact JWS:

```text
base64url(header).base64url(payload).base64url(signature)
```

Only ES256 is accepted. Headers must be exactly
`{"alg":"ES256","kid":"...","typ":"..."}` in canonical JSON. The signature is
64-byte IEEE P1363 `r || s`; `kid` is the RFC 7638 SHA-256 thumbprint.

Canonical JSON uses UTF-8 without BOM, UTF-16 key ordering, no whitespace, safe
integer values only, and ECMAScript-compatible string escaping. IDs match
`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`.

Supported `typ` values are:

| Type | Signer | Purpose |
|---|---|---|
| `af-guardians+jws` | School | Student guardian roster. |
| `af-classroom+jws` | School | Classroom teachers and students. |
| `af-grant+jws` | Guardian | Authorization windows. |
| `af-revoke+jws` | Guardian | Guardian opposition/revocation. |
| `af-cmd+jws` | Teacher | Lock or unlock command. |
| `af-time+jws` | Time authority | Signed time and optional nonce. |

Payload schemas, limits, and validation order are implemented in
`core/src/schema.ts`, `core/src/jws.ts`, and `core/src/engine.ts`.

## 4. Ingestion rules

`ingest(state, env, token)` first observes the clock, then validates the token.
The first failure returns `{ ok: false, error }` and does not apply other
changes.

- School rosters require the pinned school key, matching school/student scope,
  and increasing versions.
- Guardian statements require an existing guardian roster, matching signer and
  scope, and increasing `seq`; equal-sequence revocations replace grants.
- Teacher commands require a classroom roster and matching teacher membership.
  Unlocks end exactly one session; unknown unlocks are remembered so a later
  lock cannot resurrect that session.
- Locks require classroom membership, trusted time, valid `iat`/`nbf`/`exp`,
  policy limits, and a session that has not ended.
- Time attestations require the pinned time-authority key and update the
  trusted-clock bounds.

Accepted messages trigger maintenance: expired sessions become ended, expired
ended-session records are removed, and the record is capped by policy.

## 5. Trusted clock

The platform supplies `{ monoMs, bootId, wallMs, autoTime }`. The core keeps a
lower bound `lo` and optional upper bound `hi`:

```text
drift(Δ) = ceil(Δ * ppm / 1,000,000)
lo(now) = lo.t + Δ - drift(Δ)
hi(now) = hi.t + Δ + drift(Δ)
```

Precise synchronization with a matching nonce bounds real time to `[t, t+rtt]`.
An attestation without a requested nonce can raise only the lower bound. Clock
jumps, backward monotonic readings, and reboots are detected; the upper bound
is discarded across a reboot.

The clock is trusted only when automatic time is enabled, the wall clock is
consistent with the bounds, and reboot policy permits it. Quality is one of
`synced`, `lower-bound`, `wall-corroborated`, `degraded`, or `none`.

## 6. Guardian authorization

For each active guardian, the latest declaration by `seq` applies:

- any active revocation yields `REVOKED_BY_GUARDIAN`;
- `any` policy uses the union of valid windows;
- `all` policy uses the intersection;
- suspended guardians do not count;
- `classroomIds` restricts a grant to named classrooms.

Grants have intentionally short maximum validity and must be renewed.

## 7. Sessions, decisions, and plans

Every lock creates a random `sessionId`; unlock ends exactly that session.
`nbf` supports planned locks. A decision is locked only when trusted time,
classroom membership, guardian authorization, current time, and session timing
all permit it.

`decide` returns `locked`, `reason`, `lockedUntil`, active locks,
`nextChangeAt`, and the clock reading. `plan(horizon)` returns `[start, end)`
segments for native iOS and Android scheduling.

The kill-switch guarantee is:

```text
lock end <= min(session expiration, guardian-window end)
```

with the configured maximum session and window limits.

## 8. Platform contract

Both platforms must persist state before the first unlock, call `observe` on
startup and relevant clock/screen events, synchronize time regularly, and send
acknowledgements without personal data. Emergency calls and guardian contact
must never be blocked.

Android should reevaluate on screen/user/time changes. iOS should use `plan()`
with `DeviceActivity`; the monitor extension must apply the precomputed plan
and must not verify signatures itself.

## 9. Conformance

`core/vectors/conformance.json` contains signed keys, tokens, environments, and
expected results for scenarios. Swift and Kotlin implementations MUST pass
100% of the vectors in CI. Core tests currently cover clock behavior, canonical
JSON, JWS/JWK handling, policies, replay, rosters, authorizations, and
adversarial kill-switch properties.
