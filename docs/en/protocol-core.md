# Core Decision Protocol — Aula Foco v1

**Status:** normative draft, revision 2 (after adversarial review) · **Reference implementation:** [`core/`](../../core)
· **Vectors:** [`core/vectors/conformance.json`](../../core/vectors/conformance.json)

This is an English summary. The normative text is the Spanish specification,
[`docs/protocolo-nucleo.md`](../protocolo-nucleo.md); where they differ, the
Spanish text and the conformance vectors win. The terms MUST, MUST NOT, and MAY
are used in the RFC 2119 sense.

## 1. Decision in one line

A phone is locked only when both keys are present:

1. a signed guardian authorization whose windows contain the current time, with
   no revocation from any active guardian; and
2. a signed lock command from a teacher of a classroom the student belongs to.

The current time comes from a trusted clock that the student cannot advance.

## 2. Trust and threat model

The school verifies guardian identity before adding a key to a roster, and can
remove or suspend a guardian, which cancels that guardian's objection. The
backend MUST notify every guardian of roster changes and keep an audit log. The
phone guarantees that relabelling a guardian (new `gid`, same key) or rotating
the guardian's key does **not** erase an objection.

The time authority signs correct time. The platform uses a CSPRNG for nonces and
serializes core calls. The core does not protect against a modified, rooted, or
jailbroken operating system, Android safe mode, or `adb`. The native layer and
server heartbeats make such tampering visible.

The student phone stores public keys only:

- school keys sign guardian and classroom rosters;
- guardian keys sign grants and revocations;
- teacher keys sign commands;
- the time authority signs time attestations.

## 3. Message profile

Messages are compact JWS:

```text
base64url(header).base64url(payload).base64url(signature)
```

- **Order of checks:**
  1. The token may only use the characters `A–Z a–z 0–9 - _ .`. This is checked before the length, so the length is measured in ASCII bytes on every platform.
  2. Length limit.
  3. Three canonical base64url parts.
  4. Canonical header object.
  5. `alg` must be exactly `ES256`.
  6. The header has exactly the keys `alg`, `kid`, `typ`.
  7. Known `typ`.
  8. A 43-character `kid` (the RFC 7638 thumbprint).
  9. Canonical payload object.
  10. A 64-byte `r || s` signature.
- **No exceptions:** no token content can throw. Internal errors are reported as `MALFORMED`.
- **Canonical JSON:**
  - nesting depth at most 8, checked before parsing;
  - UTF-16 key ordering, no whitespace;
  - safe integers only;
  - strings limited to printable ASCII without `"` or `\`, so there are never escapes;
  - instants in `[0, 2^47]`;
  - `version` and `seq` in `[1, 2^48]`.
- **IDs:** match `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` as whole-string matches.
- **Windows:** strictly separated, so adjacent windows are invalid.
- **Lists:** no list may contain duplicates.

| Type | Signer | Purpose |
|---|---|---|
| `af-guardians+jws` | School | Student guardian roster. |
| `af-classroom+jws` | School | Classroom teachers and students. |
| `af-grant+jws` | Guardian | Authorization windows. |
| `af-revoke+jws` | Guardian | Guardian opposition/revocation. |
| `af-cmd+jws` | Teacher | Lock or unlock command. |
| `af-time+jws` | Time authority | Signed time and optional nonce. |

## 4. Ingestion rules

`ingest(state, env, token)` first runs `observe`, which includes maintenance.
It then validates the token. The first failure returns `{ ok: false, error }`.

- **Guardian rosters** require the pinned school key, the right scope and an increasing version. When stored, they drop the statements of guardians who are absent by both `gid` and key.
- **Classroom rosters:**
  - an unknown classroom the student is not in is **not stored** (`no-op`);
  - a classroom the student left is kept without teachers, so its version still blocks rollback.
- **Guardian statements** apply these rules in order:
  - `REVOCATION_HELD`: an existing revocation can only be replaced by the key that signed it;
  - `STALE`: `seq` lower than the stored one;
  - on equal `seq`, a revocation replaces a grant;
  - `POLICY_LIMIT`: `seq` jumps larger than `2^20` are rejected.
- **Sessions** are identified by `(classroomId, sessionId)`. Every command requires the student to be a member of the classroom.
- **Unlocks:**
  - an unlock ends exactly one session;
  - an unlock for an unknown session leaves a `precancel` record, so a lock that arrives later is not applied.
- **Locks:**
  - checked in order: no ended record, trusted time, session and plan-ahead limits, `iat` versus an **upper** bound of real time (accepted when only a lower bound is known), expiry;
  - an extension needs the same teacher and a higher `iat`;
  - `maxActiveSessions` counts started and planned sessions.
- **Ended-session records** live for `max(exp, now + H)`, with `H = maxClockSkewMs + maxPlanAheadMs + maxSessionMs`. When the log is full, `precancel` records are evicted first. Flooding it with unlocks therefore cannot erase the record of an ended session.

## 5. Trusted clock

The platform supplies `{ monoMs, bootId, wallMs, autoTime }`:

- On iOS, `bootId` is `kern.bootsessionuuid`, **not** `kern.boottime`.
- `monoMs` must be in `[0, 2^40]`.
- `wallMs` is clamped to `[0, 2^47]`.

The core keeps a lower bound `lo` and an optional upper bound `hi`, and real time always lies in `[lo, hi]`:

```text
drift(Δ) = floor(Δ/1e6)*ppm + floor(((Δ mod 1e6)*ppm + 999999)/1e6)   // exact ceil(Δ·ppm/1e6)
lo(now) = lo.t + Δ - drift(Δ)
hi(now) = hi.t + Δ + drift(Δ)
```

Readings are classified against the last observation:

- **same** boot;
- **stale**: same boot and up to 60 s back. The reading is ignored;
- **reboot**: `lo` carries over and at most 10 minutes of uptime are credited;
- **ambiguous**: new `bootId` but the monotonic clock kept counting. Only the time since the last observation is credited.

A precise synchronization with the pending, single-use nonce bounds real time to `[t, t+rtt]`:

- it is **ignored** if it contradicts `lo`, so the clock never moves backwards;
- it verifies the wall clock for **this boot** only when the wall clock is within `t + floor(rtt/2) + tolerance`.

Attestations without the pending nonce only raise `lo`.

Wall-clock jumps are detected within a boot with a tolerance capped at 10 s. By default (`trustWallAfterReboot = false`), the wall clock is trusted only if it was verified in the current boot.

Clock quality is one of `synced`, `lower-bound`, `wall-corroborated`, `degraded`, or `none`.

## 6. Guardian authorization

For each active guardian the latest statement applies. Statements filed under
the guardian's `gid` count, and so do statements signed with the guardian's
current key under another `gid`. The highest `seq` wins; on ties, a revocation
beats a grant.

- A grant counts only if it was signed with the guardian's current key.
- A revocation counts even after a key rotation.
- If any active guardian revoked, the result is `REVOKED_BY_GUARDIAN`.
- Policy `any` uses the union of windows; policy `all` uses the intersection.
- Suspended guardians do not count.
- `classroomIds` restricts a grant to the listed classrooms.

## 7. Sessions, decisions, and plans

A session starts at `nbf ?? iat` and ends at `exp`. It locks only inside the
effective guardian windows.

`decide` returns:

- `locked`, `reason` and the active `locks`;
- `lockedUntil`, the end of the **continuous** locked run, even when it spans
  several sessions;
- `nextChangeAt`, which equals `lockedUntil` while locked and is otherwise the
  start of the next run;
- the clock reading.

`plan(horizon)` returns `[start, end)` segments for each session, for iOS
`DeviceActivity` and Android alarms.

**Kill-switch.** No session locks for longer than `maxSessionMs` (6 h) on the
trusted timeline. That timeline never runs ahead of real time and only advances
while the phone is powered on, so no phone can stay locked indefinitely.

## 8. Platform contract

**Serialize core calls.** Use one writer. Read the state and `Env` inside the
critical section and persist atomically.

**Persist** state in storage that is available before the first unlock.

**Call `observe`:**

- on boot, screen on and unlock;
- synchronously on time or timezone changes;
- on shutdown;
- every 60 s or less while any session is stored.

**Synchronize time** on connect and at least every 5 minutes, using
CSPRNG nonces of at least 128 bits.

**Send acknowledgements** without personal data.

**Never block** emergency calls or calls to guardians.

On iOS, apply `requireAutomaticDateAndTime` and drive `DeviceActivity` from
`plan()`. The monitor extension MUST NOT verify signatures.

## 9. Conformance

`core/vectors/conformance.json` holds 56 scenarios with 789 steps. Each `decide`
step stores the full decision, including the exact `clock.now`, `lo` and `hi`.
Every step also stores `digest`: the SHA-256 of the canonical normative state
summary defined in `core/src/digest.ts`.

Swift and Kotlin implementations MUST pass 100% of the vectors in CI.

`npm run mutants` applies 74 plausible porting mistakes and checks that the
vectors alone detect each one. They currently detect all 74.
