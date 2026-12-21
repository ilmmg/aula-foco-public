# Implementation and Technical Assembly Plan

**Documentation:** [English](implementation-plan.md) · [Español](../plan-implementacion.md)

Status: planning proposal · 2026-11-08 · Dependency versions were checked that
day against npm, Maven Central, and the Expo SDK 58 module table.

This plan takes the matrix of 11 audited open-source repositories and arranges
it into technical sprints on top of Aula Foco's actual structure. Each
repository was evaluated against the [core protocol](protocol-core.md), which is
normative: when an idea from the matrix contradicts it, the protocol wins and
the plan explains why. **This plan does not change the protocol.**

## Contents

1. [Summary](#1-summary)
2. [Starting point](#2-starting-point)
3. [Verdict per repository](#3-verdict-per-repository)
4. [Why not Kronos or Macaroons](#4-why-not-kronos-or-macaroons)
5. [Target architecture](#5-target-architecture)
6. [Sprints](#6-sprints)
7. [Consolidated dependencies](#7-consolidated-dependencies)
8. [Critical path](#8-critical-path)
9. [Open decisions](#9-open-decisions)
10. [Risks](#10-risks)

## 1. Summary

| Layer | Adopted | Rejected |
|---|---|---|
| iOS / Android blocking | `expo-app-blocker` (MIT) structure with `@bacons/apple-targets`; 3-step onboarding; entitlement checklist | Those repos' own blocking logic: the core's `decide()` and `plan()` replace it |
| Sync and privacy | Closed, minimal WebSocket protocol; one device per student; multi-tenant schema without PII; encryption at rest with `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY` | Dynamic attendance QR |
| Clock and cryptography | Nothing new: [`core/src/clock.ts`](../../core/src/clock.ts) already computes "reference time + monotonic", with a **signed** attestation | Kronos / TrueTime (unauthenticated NTP) and Macaroons (HMAC secret inside the phone) |

Three findings change the order of work:

1. **The current Android client does not run on a phone.** The core uses
   `node:crypto`, which Hermes lacks; the Kotlin modules are not registered; the
   accessibility service never activates (details in §2).
2. **The core must be ported to Kotlin and Swift.** Protocol §13 already
   requires it, and the Android service and iOS extensions must work with the
   app closed, without JavaScript.
3. **Apple approves the Family Controls entitlement**, which can take weeks. It
   is requested in Sprint 0 so it does not hold up Sprint 5.

## 2. Starting point

| Component | Current state | Consequence |
|---|---|---|
| `core/` | Complete TypeScript reference: 56 scenarios, 789 steps, mutants. Uses `node:crypto` | Does not run in React Native. It is ported instead of bundled |
| [`mobile/src/engine-bridge.ts`](../../mobile/src/engine-bridge.ts) | Imports `core` directly; state only in memory; nonce from `Math.random`; `autoTime` falls back to `true`; fallback `Env` from `performance.now()` | Violates §6.4 (nonce ≥ 128 bits from a cryptographic generator) and §11 (single writer, atomic persistence). Replaced |
| `mobile/modules/*` | Kotlin without `expo-module.config.json`, `build.gradle`, or `ReactPackage` | The modules are neither compiled nor registered |
| [`AulaFocoAccessibilityService.kt`](../../mobile/modules/accessibility/android/src/main/java/com/aulafoco/accessibility/AulaFocoAccessibilityService.kt) | `isDeviceLocked` is never set to `true`; exempts any package whose name contains `phone` or `dialer` | The service never acts, and would be easy to evade (`com.x.phonegame`) |
| [`LockOverlayModule.kt`](../../mobile/modules/lock-overlay/android/src/main/java/com/aulafoco/overlay/LockOverlayModule.kt) | `TYPE_APPLICATION_OVERLAY` tied to `currentActivity` | No foreground activity means no overlay; §11 requires `TYPE_ACCESSIBILITY_OVERLAY` |
| [`backend/src/db.ts`](../../backend/src/db.ts) | `name` column on students, guardians, and teachers; private keys in plain text | Contradicts "opaque pseudonymous IDs" (§4.2) and the [security](security.md) checklist |
| [`backend/src/ws.ts`](../../backend/src/ws.ts) | Identifies the device by `deviceId` in the URL; acknowledgements accept free-form fields | Anyone who knows a `deviceId` can read that student's tokens and forge acknowledgements |
| iOS | Does not exist | Sprints 4 and 5 |
| Expo | SDK 52 / React Native 0.76.7 | Move to SDK 58 / RN 0.88.1 before adding iOS targets (`expo-app-blocker` needs Expo ≥ 54) |

## 3. Verdict per repository

**License rule.** Aula Foco is distributed under Apache-2.0 (decision D2, made
on 2026-12-04). Therefore:

- **MIT / Apache-2.0:** code may be reused, keeping the notice in
  `THIRD_PARTY_NOTICES.md`.
- **AGPL-3.0, GPL-3.0, PolyForm Noncommercial, or no license:** study the
  pattern only and write our own code. Do not copy fragments: AGPL and GPL would
  force Aula Foco under that license, PolyForm forbids commercial use, and
  without a license there is no permission to use the code.

| Repository | License · last activity | What we take | Verdict |
|---|---|---|---|
| [`eylonshm/expo-app-blocker`](https://github.com/eylonshm/expo-app-blocker) | MIT · 2026-07 | `targets/` (DeviceActivityMonitor, ShieldAction, ShieldConfiguration) with an App Group; on Android, foreground service, `OverlayManager`, `BootReceiver`, and preferences | **Adopt the structure.** Not installed as a dependency: its blocking logic is replaced by the core |
| [`EvanBacon/expo-apple-targets`](https://github.com/EvanBacon/expo-apple-targets) (`@bacons/apple-targets`) | MIT · 2026-11 | Generates iOS targets from `expo-target.config.js` | **Adopt** as a dependency |
| [`autonomous-ai/autonomous-key`](https://github.com/autonomous-ai/autonomous-key) | No license · 2026-06 | 3-step wizard to enable accessibility and "Allow restricted settings" on Android 13+ | **Pattern only** |
| [`slavayosome/papatime-oss`](https://github.com/slavayosome/papatime-oss) | AGPL-3.0 · 2026-06 | Interval-based shields; the client cannot write the policy | **Pattern only.** Matches "the backend transports, the device decides" |
| [`christianp-622/ScreenBreak`](https://github.com/christianp-622/ScreenBreak) | No license · 2025-04 | Swift use of `FamilyControls`, `ManagedSettings`, and `DeviceActivity` | **Pattern only** |
| [`Siddhu7007/screen-time-api-agent-skill`](https://github.com/Siddhu7007/screen-time-api-agent-skill) | MIT · 2026-10 | `com.apple.developer.family-controls` on every target; defensive handling of opaque tokens | **Adopt as a checklist** (Sprint 5) |
| [`timelimit/opentimelimit-android`](https://codeberg.org/timelimit/opentimelimit-android) | GPL-3.0 · 2024-12 · **hosted on Codeberg, not GitHub** | `AccessibilityService` + `DevicePolicyManager` | **Pattern only, limited.** See Sprint 6: without MDM, Device Admin does not prevent uninstalling |
| [`adambie/screenguard`](https://github.com/adambie/screenguard) | AGPL-3.0 · 2026-10 · Rust | Minimal WebSocket protocol; offline cache of the last rule; ban on sending screenshots, keystrokes, or files | **Pattern only.** The closed schema is written in `backend/src/ws-protocol.ts` |
| [`SayedaHaneen/Smart-Attendance-System`](https://github.com/SayedaHaneen/Smart-Attendance-System) | No license · 2026-07 · PHP | A single device per student | **Adapt:** the binding is a hardware key, not a `device_identifier` (which is spoofable on a rooted phone). Dynamic QR: **rejected** (D6) |
| [`timwonderer/classroom-economy`](https://github.com/timwonderer/classroom-token-hub) | PolyForm Noncommercial 1.0.0 · 2026-11 · **renamed to `classroom-token-hub`** | Multi-tenant without PII; separate keys for encryption and pepper | **Pattern only** |
| [`MobileNativeFoundation/Kronos`](https://github.com/MobileNativeFoundation/Kronos), [`lyft/Kronos-Android`](https://github.com/lyft/Kronos-Android), [`hautvfami/flutter-kronos`](https://github.com/hautvfami/flutter-kronos) | Apache-2.0 · 2025-06 / 2023-03 / 2025-11 | The "reference time + monotonic uptime" idea | **Reject** (§4). The project does not use Flutter |
| [`ecordell/pymacaroons`](https://github.com/ecordell/pymacaroons), [`nitram509/macaroons.js`](https://github.com/nitram509/macaroons.js) | MIT / Apache-2.0 | Guardian and teacher caveats | **Reject** (§4) |

## 4. Why not Kronos or Macaroons

### Kronos / TrueTime

- Kronos queries **unauthenticated** NTP servers. With their own access point,
  a student can answer with any time they like and bring the end of the lock
  forward.
- `clock.ts` already does what Kronos promises, with guarantees Kronos lacks:
  an ES256 attestation with a single-use nonce (§6.4), `[lo, hi]` bounds with
  bounded drift (§6.2), detection of system-clock jumps (§6.3), and reboots
  detected through `bootId` (§6.1).
- **"If the device reboots, invalidate the cache and require
  resynchronization"**, taken literally, opens a hole. Without trusted time the
  core returns `NO_TRUSTED_TIME` and **does not lock**: rebooting in airplane
  mode would unlock the phone (QA-05). The protocol already handles this
  better. After a reboot it keeps `lo` (crediting at most 10 min of uptime) and
  drops `hi` and any pending sync. The lock comes back at the first `observe`
  and ends at 13:00 plus the time the phone was off. Resynchronization is
  forced as soon as the network returns.
- **Offline 13:00 kill-switch:** the guardian window and the session `exp`
  already guarantee it (§9), and the `qa03-*` vectors test it. What is missing
  is native: applying the end of the segment with the app closed (Sprints 2 and
  5).

### Macaroons

- A macaroon is verified by recomputing the HMAC chain from the **root key**.
  To verify it on the phone, that key has to be on the phone, and anyone who
  extracts it from the app can mint guardian authorizations and teacher
  commands for any student. The protocol forbids this: "the student phone only
  stores public keys" (§3), and [security](security.md) rules out HS256 and
  private keys inside the app.
- The third-party (teacher) caveat adds another secret shared between the
  teacher and the issuer.
- The backend is Node.js, not Python: `pymacaroons` does not apply.
- The intended semantics already exist with asymmetric signatures:

| Matrix request | Aula Foco equivalent |
|---|---|
| Guardian first-party caveat: 8:00–13:00 window | `af-grant+jws` with UTC `windows`, signed by the guardian (§4.3, §7) |
| Teacher third-party caveat | `af-cmd+jws` signed by a teacher on the classroom roster (§5.4) |
| Lightweight HMAC verifier on the phone | `ingest` / `decide` ported to Kotlin and Swift, using `java.security` and CryptoKit (no dependencies) |
| The client only reads state from the cloud | The phone signs nothing that affects others; its credential only allows receiving tokens, requesting time, and sending acknowledgements (Sprint 3) |

## 5. Target architecture

```mermaid
flowchart LR
  subgraph WEB[web/ · PWA]
    TUT[Guardian<br/>af-grant / af-revoke]
    DOC[Teacher<br/>af-cmd]
    ADM[School<br/>rosters + QR]
  end
  subgraph BE[backend/ · Node 22 + SQLite]
    API[HTTP Hono]
    WSP[ws-protocol.ts<br/>closed schema]
    AUTH[auth/device.ts<br/>signed challenge]
    SEC[secrets.ts<br/>encryption + pepper]
  end
  subgraph AND[mobile/ · Android]
    FGS[EnforcementService] --> STK[EngineStore<br/>core-kotlin]
    STK --> ACC[AccessibilityService<br/>+ overlay]
    STK --> ALR[PlanAlarms<br/>monotonic]
  end
  subgraph IOS[mobile/ · iOS]
    MOD[EnforcementModule] --> STS[EngineStore<br/>core-swift]
    STS -->|plan.json in App Group| DAM[DeviceActivityMonitor]
    DAM --> SHC[ShieldConfiguration]
    DAM --> SHA[ShieldAction]
  end
  VEC[(core/vectors<br/>conformance.json)]
  WEB -->|JWS ES256| API
  WSP <-->|tokens · acks| FGS
  WSP <-->|tokens · acks| MOD
  VEC -.CI.-> STK
  VEC -.CI.-> STS
```

Connection rules:

- **JavaScript does not decide.** The React Native UI talks to a native
  `EnforcementModule` (same API on Android and iOS): `enroll(qr)`,
  `getStatus()`, `onboardingChecks()`, and the `onDecision` event.
- **One writer per platform.** `EngineStore` serializes every core call: read
  the state, read the `Env` at that moment, call the core, and persist
  atomically (§11).
- **Android** keeps the WebSocket open from a foreground service, so commands
  arrive with the app closed.
- **iOS** cannot keep a WebSocket open in the background. The
  `DeviceActivityMonitor` extension applies a precomputed plan and **does not
  verify signatures** (§11). Immediate commands with the app closed need a
  silent push (D4); scheduled locks with `nbf` always work.
- **The conformance vectors are the contract.** Kotlin and Swift pass 100 % in
  CI, like the TypeScript reference.

## 6. Sprints

Durations are estimates for one person. §8 shows what can run in parallel.

### Sprint 0 — Foundations and paperwork (1 week)

**Goal.** Clear what blocks the other sprints: the Apple entitlement, the
license, Expo 58, and CI.

**Progress (2026-12-04).** License (D2), CI, `android/` → `mobile/` (D1), and
Expo 58 (RN 0.88.1, React 19.3, TypeScript 6) are done. The Apple entitlement
request is **deferred** until Android works (after S2): Android comes first and
the MVP does not include iOS.

| File / task | Action | Purpose |
|---|---|---|
| Apple Developer portal | Request *Family Controls (Distribution)* for `com.aulafoco.student` and each extension: `.DeviceActivityMonitor`, `.ShieldConfiguration`, `.ShieldAction`. Create the App Group `group.com.aulafoco.student` | Sprint 5 critical path |
| `android/` → `mobile/` | `git mv` (D1) | The Expo app gains iOS alongside Android |
| `package.json` (root) | Modify | `test:android` → `test:mobile`, `dev:mobile`, etc. |
| `mobile/package.json` | Modify | Expo 58 |
| `mobile/app.json` | Modify | `ios.bundleIdentifier`, `ios.appleTeamId`, App Group in `ios.entitlements`, `@bacons/apple-targets` and `expo-build-properties` plugins |
| `.github/workflows/ci.yml` | New | `core`, `backend`, `web` jobs; placeholders for `core-kotlin` and `core-swift` |
| `LICENSE`, `THIRD_PARTY_NOTICES.md` | New | D2 and MIT notices for reused code |

**Dependencies.**

```bash
cd mobile
npm install expo@~58.0.23
npx expo install --fix
npx expo install expo-dev-client expo-build-properties
npm install --save-dev --save-exact @bacons/apple-targets@5.0.0
npx expo-doctor
```

`npx expo install --fix` moves `react-native` to 0.88.1 and `react` to 19.3.0.

**Exit criteria.**

- [ ] Entitlement requested and App Group created. *Deferred: requested when S2 closes.*
- [x] `npx expo prebuild --clean` generates Android without errors (checked by CI). iOS when it resumes.
- [x] CI green for `core`, `backend`, `web`, and `android`, with license checks.

### Sprint 1 — Core in Kotlin (2–3 weeks)

**Goal.** `core-kotlin`, a pure Kotlin/JVM module, passes 100 % of the vectors,
including each step's `digest`.

| File | Mirrors | Notes |
|---|---|---|
| `core-kotlin/settings.gradle.kts`, `build.gradle.kts`, `gradle/wrapper/*` | — | No Android dependencies: tested with `./gradlew test`, no SDK needed |
| `src/main/kotlin/com/aulafoco/core/Base64Url.kt` | `base64url.ts` | Canonical base64url (§4.1) |
| `CanonicalJson.kt` | `canonical-json.ts` | Hand-written parser. Do not validate with `org.json` or kotlinx: they reorder keys and convert numbers |
| `Jwk.kt`, `Jws.kt` | `jwk.ts`, `jws.ts` | `KeyFactory("EC")`, `Signature("SHA256withECDSA")`, P1363 ↔ DER conversion, RFC 7638 thumbprint |
| `Schema.kt`, `Types.kt`, `Policy.kt` | `schema.ts`, `types.ts`, `policy.ts` | Regex with `matches()` on the whole string (§4.2) |
| `Clock.kt`, `Intervals.kt` | `clock.ts`, `intervals.ts` | `Long` arithmetic; overflow-free drift formula (§6.2) |
| `Authorization.kt`, `Engine.kt` | `authorization.ts`, `engine.ts` | `createDeviceState`, `observe`, `beginTimeSync`, `ingest`, `decide`, `plan`, all pure |
| `Digest.kt` | `digest.ts` | Normative state summary, SHA-256 |
| `src/test/kotlin/com/aulafoco/core/ConformanceTest.kt` | `vectors.test.ts` | Runs the 56 scenarios / 789 steps in `../core/vectors/conformance.json` |
| `.github/workflows/ci.yml` | — | `core-kotlin` job |

**Dependencies.** None in production (`java.security`, `java.util.Base64`).
Tests only: `org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0` (to read
the vectors) and `junit:junit:4.13.2`. The Kotlin plugin uses the same version
Expo SDK 58 sets in the generated `android/build.gradle`, so compilers are not
mixed. JDK 17 or later.

**Connections.** In Sprint 2 the config plugin adds `include(":core-kotlin")`
to the generated `settings.gradle`, and the Expo module declares
`implementation project(":core-kotlin")`.

**Exit criteria.**

- [x] 100 % of the vectors with identical `expect` and `digest` (56 scenarios, 789 steps).
- [x] `npm run mutants` in `core/` still detects every mutant.

**Progress (2026-12-04).** Done. Kotlin 2.2.0 and Gradle 9.4.1, the same versions as
Expo SDK 58. The policy lives in `PolicyDefaults.kt` because the `Policy` type is in
`Types.kt`. Five manual mutants of the port (drift, held revocation, JSON key order,
off-curve point, and lock end) each fail between 1 and 169 steps. CI runs the
`core-kotlin` job.

### Sprint 2 — Android lock enforcement (3 weeks)

**Goal.** The phone locks and unlocks with the app closed, after a reboot, and
without a network, following `core-kotlin`'s `decide()`.

**References.** `expo-app-blocker` (service, overlay, boot receiver),
`autonomous-key` (onboarding), `opentimelimit-android` (accessibility pattern).

Files under `mobile/modules/aulafoco-enforcement/`:

| File | Action | What it does |
|---|---|---|
| `expo-module.config.json`, `android/build.gradle` | New | Registers the module (today's modules are not linked) and depends on `:core-kotlin` |
| `android/src/main/AndroidManifest.xml` | New | Service, receivers, `directBootAware` |
| `.../EngineStore.kt` | New | Single writer (serial executor): state → `Env` → core → `AtomicFile` in *device-protected storage* (§11) |
| `.../EnvReader.kt` | Replaces `DeviceEnvModule.kt` | `elapsedRealtime`, `BOOT_COUNT`, `currentTimeMillis`, `AUTO_TIME`. Throws on error: no made-up defaults |
| `.../EnforcementService.kt` | New | Foreground service: WebSocket (OkHttp, already bundled with React Native); `beginTimeSync` every ≤ 5 min with a `SecureRandom` nonce (≥ 128 bits); `observe` every ≤ 60 s while sessions exist; acknowledgements |
| `.../AulaFocoAccessibilityService.kt` | Rewrite | Reads the latest decision from `EngineStore` and shows a `TYPE_ACCESSIBILITY_OVERLAY`. Exempts only the default dialer (`TelecomManager.getDefaultDialerPackage()`), the app itself, and emergency calls. Keeps `canRetrieveWindowContent="false"`: never reads screen content |
| `.../LockOverlay.kt` | Replaces `LockOverlayModule.kt` | Reason, until when, emergency, and calling the guardians (§11) |
| `.../SystemEventsReceiver.kt` | New | `LOCKED_BOOT_COMPLETED`, `BOOT_COMPLETED`, `TIME_SET`, and `TIMEZONE_CHANGED` from the manifest; `SCREEN_ON`, `USER_PRESENT`, and `ACTION_SHUTDOWN` registered by the service. All of them call `observe` |
| `.../PlanAlarms.kt` | New | Inexact `ELAPSED_REALTIME_WAKEUP` alarm at `nextChangeAt`, converted to monotonic time: independent of the system clock |
| `.../DeviceKey.kt` | New | Non-exportable P-256 pair in Android Keystore (StrongBox when available, otherwise TEE). Signs the Sprint 3 challenge |
| `.../EnforcementModule.kt` | New | JavaScript API (Expo Modules) described in §5 |
| `mobile/src/screens/OnboardingScreen.tsx` | New | 3-step wizard. **1)** What the app does and what the guardian authorized. **2)** Enable accessibility; on Android 13+ installed outside Play, guide to *App info → ⋮ → Allow restricted settings*. **3)** Notifications, battery exemption, and final check |
| `mobile/src/engine-bridge.ts` | Rewrite | Thin client of the native module. The `core` import and the fallback `Env` are removed |
| `mobile/plugins/withAulaFocoNative.js` | Modify | `foregroundServiceType="specialUse"` (Android 14+), receivers, `include(":core-kotlin")` |
| `mobile/modules/{device-env,lock-overlay,accessibility}` | Delete | Replaced by `aulafoco-enforcement` |

**Permissions.** Add `FOREGROUND_SERVICE_SPECIAL_USE`, `RECEIVE_BOOT_COMPLETED`,
`POST_NOTIFICATIONS`, and `CAMERA` (to scan the enrollment QR). Remove
`SYSTEM_ALERT_WINDOW`, which the accessibility overlay does not need. **No
`UsageStatsManager`:** the accessibility event already gives the foreground
package, while `PACKAGE_USAGE_STATS` exposes the student's usage history.

**Dependencies.**

```bash
cd mobile
npx expo install expo-camera
```

**Connections.** WebSocket → `EnforcementService` → `EngineStore.ingest` →
`decide` → (a) accessibility overlay, (b) `PlanAlarms`, (c) acknowledgement to
the backend, (d) `onDecision` event for the UI.

**Exit criteria** (on physical phones: Android 13, 14, 15, and 16, at least one
Samsung and one Xiaomi):

- [ ] Locks with the app swiped away from recents.
- [ ] Reboot in airplane mode: the lock returns and ends at 13:00 plus the time
      off (QA-05).
- [ ] Changing the time or time zone does not bring the unlock forward (QA-04).
- [ ] Emergency calls and calls to the guardians always work.

**Progress (2026-12-04).** Code complete and the APK builds; the four criteria
above need physical phones and are a checklist in the PR. Differences from the
table:

- `core-kotlin` is compiled inside the module through a `srcDir` instead of
  `include(":core-kotlin")`, which avoids adding a JVM subproject (and its Kotlin
  plugin) to the Android build.
- The service, receivers, and accessibility service are declared in the module's
  `AndroidManifest.xml`, which Android merges: the `withAulaFocoNative.js` config
  plugin was removed. Permissions and the blocked `SYSTEM_ALERT_WINDOW` live in
  `app.json`.
- The lock screen does not exempt the app itself (its events are ignored so it
  does not flicker); it exempts the default dialer, `com.android.phone`,
  `com.android.server.telecom`, and `com.android.systemui`.
- Calling guardians opens the dialer with no number: the server stores no phone
  numbers (zero personal data).
- State is persisted with `StateCodec` (in `core-kotlin`), tested against the 789
  vector steps.
- `core-kotlin` is now Android-portable: its own base64url, DER signatures with
  `SHA256withECDSA`, and P-256 parameters as constants
  (`SHA256withECDSAinP1363Format` and `java.util.Base64` do not exist on Android).
- MVP: `usesCleartextTraffic` to talk to the development server over HTTP.

### Sprint 3 — PII-free backend, encryption, and device credential (2 weeks)

**Goal.** The backend stores no personal data, encrypts what is sensitive, and
only accepts devices that prove they hold their hardware key.

**References.** `classroom-economy` (multi-tenant without PII, separate keys),
`screenguard` (minimal protocol), `Smart-Attendance-System` (one device per
student).

| File | Action | What it does |
|---|---|---|
| `backend/src/migrate.ts`, `backend/src/migrations/0001_base.sql`, `0002_zero_pii.sql` | New | Versioned migrations with `PRAGMA user_version`. `0002` drops `name` from `students`, `guardians`, and `classroom_teachers`; adds `device_key_jwk` and `device_key_kid` |
| `backend/src/crypto/secrets.ts` | New | Loads `AF_ENCRYPTION_KEY` and `AF_PEPPER_KEY` (32 base64url bytes each, distinct). Without them the server refuses to start outside development. `seal` / `open` with AES-256-GCM |
| `backend/src/crypto/pseudonym.ts` | New | `studentId = "s" + base64url(HMAC-SHA256(pepper, schoolId ‖ internalId))`, truncated to 22 characters. The school's internal ID is used and discarded |
| `backend/src/keys.ts` | Modify | School and time private keys sealed with `AF_ENCRYPTION_KEY` until they move to KMS (Sprint 7) |
| `backend/src/auth/device.ts` | New | One device per student. During in-person enrollment the phone sends its hardware public JWK. The WebSocket opens with a challenge (nonce) the phone signs with ES256. Re-enrolling requires an in-person QR and revokes the previous key |
| `backend/src/auth/operators.ts` | New | Guardians and teachers already hold ES256 keys: sign-in by signed challenge, no passwords or email |
| `backend/src/ws-protocol.ts` | New | Closed schema. Server → phone: `challenge`, `sync`, `token`, `pong`. Phone → server: `auth`, `ack {locked, reason, lockedUntil, quality}`, `ping`. Exact keys, enums, ≤ 1 KB. Any other message closes with `4002` |
| `backend/src/ws.ts` | Modify | `maxPayload: 4096`; identity comes from the key, not the URL; acknowledgements no longer carry `studentId` |
| `backend/src/middleware/rate-limit.ts` | New | Token bucket per IP and per key |
| `backend/test/zero-pii.test.ts` | New | Walks `PRAGMA table_info` and fails if a forbidden column appears (`name`, `email`, `phone`, `dni`, `lat`, `lng`, `address`, …) |
| `backend/test/ws-protocol.test.ts` | New | Rejects unknown fields, binary frames, and any attempt to send screenshots, keystrokes, or files |
| `web/src/views/*.tsx` | Modify | Display names live only in the teacher's or guardian's browser: the school portal produces a local alias file at enrollment |
| `docs/api-backend.md`, `docs/seguridad.md` | Modify | New authentication and a table of processed data |

**Dependencies.** None new: `node:crypto` and `node:sqlite` cover encryption,
HMAC, and signatures. Updates within the current ranges:

```bash
cd backend
npm update hono ws   # hono 4.13.17, ws 8.22.2
```

**Connections.** `DeviceKey` (Sprints 2 and 5) ↔ `auth/device.ts`.
Acknowledgement reasons are those of `decide()` plus platform reasons:
`ACCESSIBILITY_OFF`, `PLATFORM_AUTH_REVOKED`, and `PROTECTION_DISABLED`.

**Exit criteria.**

- [x] `zero-pii.test.ts` passes.
- [x] Without `AF_ENCRYPTION_KEY` or `AF_PEPPER_KEY` the server does not start.
- [x] The WebSocket rejects connections without a signed challenge.
- [x] A second phone for the same student is rejected without an in-person QR.

**Progress (2026-12-04).** Done, with two differences from the table:
migrations are TypeScript (`src/migrate.ts`) instead of `.sql` files, because
0002 also seals existing keys; and routes are built from a context
(`src/app.ts`) instead of singletons, so tests run real servers. School
administration is still unauthenticated. The mobile app stays incompatible
until Sprint 2 (it needs `DeviceKey`).

### Sprint 4 — Core in Swift (2–3 weeks)

**Goal.** `core-swift`, a SwiftPM package, passes 100 % of the vectors.

| File | Notes |
|---|---|
| `core-swift/Package.swift` | `swift-tools-version: 5.9`; iOS 16 and macOS 13; no dependencies |
| `core-swift/Sources/AulaFocoCore/*.swift` | The same 12 files as in Kotlin |
| Cryptography | CryptoKit: `P256.Signing.PublicKey(x963Representation:)` with `0x04 ‖ x ‖ y`; `P256.Signing.ECDSASignature(rawRepresentation:)` takes the 64-byte `r ‖ s` of §4.1 directly; `SHA256` |
| JSON | Hand-written parser. Do not validate with `JSONSerialization` or `JSONDecoder`: they turn integers into `Double` and do not preserve order |
| Regex | `wholeMatch` on the whole string (§4.2) |
| `Tests/AulaFocoCoreTests/ConformanceTests.swift` | Reads `conformance.json` as a resource; CI copies it from `core/vectors/` |
| `.github/workflows/ci.yml` | `core-swift` job on `macos-latest`: `swift test` |

**Dependencies.** None.

**Exit criteria.**

- [ ] 100 % of the vectors with identical `expect` and `digest`.

### Sprint 5 — iOS: app and three extensions (3–4 weeks)

**Prerequisites.** Approved entitlement (Sprint 0) and a physical iPhone: the
Screen Time APIs do not work in the simulator.

**References.** `expo-app-blocker` (`targets/`), `@bacons/apple-targets`,
`papatime-oss` and `ScreenBreak` (Swift patterns), `screen-time-api-agent-skill`
(checklist).

| File | What it does |
|---|---|
| `mobile/targets/DeviceActivityMonitor/expo-target.config.js` | `type: "device-activity-monitor"`, `deploymentTarget: "16.0"`, frameworks `DeviceActivity`, `ManagedSettings`, and `FamilyControls`, Family Controls and App Group entitlements |
| `mobile/targets/DeviceActivityMonitor/DeviceActivityMonitorExtension.swift` | `intervalDidStart` applies the shield and `intervalDidEnd` removes it. Reads `plan.json` from the App Group. **Does not import the core or verify signatures** (~6 MB limit, §11) |
| `mobile/targets/ShieldConfiguration/expo-target.config.js`, `ShieldConfigurationExtension.swift` | `type: "shield-config"`. Shows the reason, until when, and how to ask for help (§11) |
| `mobile/targets/ShieldAction/expo-target.config.js`, `ShieldActionExtension.swift` | `type: "shield-action"`. Buttons never unlock: they close the blocked app or post a notification that opens Aula Foco to ask for help |
| `mobile/modules/aulafoco-enforcement/ios/AulaFocoEnforcement.podspec` | Includes the sources from `core-swift/Sources/AulaFocoCore` (validate the linking at the start of the sprint) |
| `.../ios/EnforcementModule.swift` | The same JavaScript API as Android |
| `.../ios/EngineStore.swift` | Single writer (serial queue); App Group file with `NSFileProtectionCompleteUntilFirstUserAuthentication` and atomic writes |
| `.../ios/EnvReader.swift` | `mach_continuous_time`, `kern.bootsessionuuid` (never `kern.boottime`); `autoTime = true` only once `requireAutomaticDateAndTime` is applied |
| `.../ios/ScheduleBuilder.swift` | `plan(horizon)` → `DeviceActivitySchedule` of at least 15 min; `stopMonitoring` before rescheduling; writes `plan.json` |
| `.../ios/ShieldStore.swift` | `ManagedSettingsStore`: category shield and `dateAndTime.requireAutomaticDateAndTime = true` |
| `.../ios/Authorization.swift` | `AuthorizationCenter.shared.requestAuthorization(for:)` per D3 |
| `.../ios/DeviceKey.swift` | `SecureEnclave.P256.Signing.PrivateKey` for the Sprint 3 challenge |
| `mobile/app.json` | App Group in `ios.entitlements`; `expo-build-properties` with `ios.deploymentTarget: "16.0"` |

**Entitlement and token checklist.**

- [ ] `com.apple.developer.family-controls` on the app **and on every
      extension**.
- [ ] The same App Group on all four targets.
- [ ] `FamilyActivitySelection` is stored only in the App Group and never sent
      to the backend. If it cannot be decoded (reinstall, iOS update), ask for
      the selection again instead of failing.
- [ ] Extensions do no heavy work and use no network. On error, they leave the
      shield as it was and log the problem locally.
- [ ] App Review notes: why Screen Time is used, who consents (the guardian),
      and which data is not collected.

**Dependencies.** Those from Sprint 0 (`@bacons/apple-targets@5.0.0`,
`expo-build-properties`). Nothing new.

**Connections.** `EnforcementModule` → `EngineStore` (`core-swift`) → `plan()` →
`ScheduleBuilder` → `plan.json` in the App Group → `DeviceActivityMonitor` →
`ManagedSettingsStore` → `ShieldConfiguration` / `ShieldAction`.

**Exit criteria** (physical iPhone):

- [ ] With the app closed, the shield goes up at 8:00 and comes down at 13:00.
- [ ] The student cannot change the time manually.
- [ ] Phone and emergency calls always reachable (QA-08).

### Sprint 6 — Consent-based protection and heartbeat (2 weeks)

**Goal.** Make uninstalling or disabling the app **visible**, without MDM. The
protocol frames it this way (§2): tampering is visible, not impossible.

| File | What it does |
|---|---|
| `backend/src/heartbeat.ts` | During a session, a device with no acknowledgement for more than 2 min becomes "no signal" |
| `web/src/views/TeacherView.tsx` | Shows "no signal", `ACCESSIBILITY_OFF`, `PLATFORM_AUTH_REVOKED`, and `PROTECTION_DISABLED` |
| `web/src/views/TutorView.tsx` | Optional "extra uninstall protection" switch |
| `mobile/modules/aulafoco-enforcement/android/.../AulaFocoDeviceAdminReceiver.kt`, `res/xml/device_admin.xml` | **Optional, policy-free** Device Admin, enabled by the student with the guardian's consent. `onDisableRequested` warns and `onDisabled` sends `PROTECTION_DISABLED` |
| `mobile/modules/aulafoco-enforcement/ios/Authorization.swift` | Observes `authorizationStatus`; if revoked, sends `PLATFORM_AUTH_REVOKED` |

**`DevicePolicyManager` limit.** A regular Device Admin does not prevent
uninstalling: it has to be deactivated first, and that is detectable. Blocking
uninstall (`setUninstallBlocked`) requires Device Owner or Profile Owner, i.e.
MDM, which is out of scope for consent-based BYOD. On iOS, `.child`
authorization already prevents deleting the app without the guardian.

**Dependencies.** Optional, only if Android key attestation is added:
`@peculiar/asn1-android@3.0.0` on the backend.

**Exit criteria.**

- [ ] Uninstalling, force-stopping, or disabling accessibility shows up in the
      teacher console within 3 min.

**Progress (2026-12-21, Android).** Implemented `backend/src/heartbeat.ts`
(`no_signal` > 2 min), optional policy-free `AulaFocoDeviceAdminReceiver.kt`
(`PROTECTION_DISABLED`), voluntary toggle in `TutorView.tsx`, and
`Sin señal (> 2 min)` / `PROTECTION_DISABLED` display in `TeacherView.tsx`.
Pending: `Authorization.swift` (iOS, Sprint 5) and real-device Android 13–16
timing validation (< 3 min).

### Sprint 7 — Hardening and pilot (2+ weeks)

Items from the [security](security.md) checklist:

- [x] Administration authentication (`AF_ADMIN_TOKEN` + `schoolId`-scoped ES256
      `role: 'admin'` sessions), `AF_REQUIRE_TLS=1` / HSTS, `AF_TRUST_PROXY=1`,
      security headers, `X-Request-Id`, and JSON logs (`AF_LOG_JSON=1`).
- [x] `usesCleartextTraffic: false` by default in `mobile/app.json` (dev opt-in
      via `AF_ALLOW_CLEARTEXT=1` in `mobile/app.config.js`).
- [x] Hash-chained audit log (`audit_log`, `GET /api/schools/:schoolId/audit`).
- [x] Encrypted backups with tested restore (`scripts/backup-db.mjs`) and load
      test script (`scripts/load-test.mjs`).
- [ ] School and time keys in KMS/HSM (replaces the Sprint 3 sealing).
- [ ] Live HTTPS/WSS deployment, release APK signing outside the repo, and
      1,000-device load test on target hardware.
- [ ] Privacy and legal review under applicable local data-protection laws.
- [ ] Two-week pilot in one classroom with the QA-01 to QA-08 checklist.

## 7. Consolidated dependencies

Checked on 2026-11-08. Expo packages are installed with `npx expo install`,
which pins the SDK-compatible version.

| Package | Version | Where | Sprint | Purpose |
|---|---|---|---|---|
| `expo` | `~58.0.23` | `mobile` | 0 | SDK compatible with `@bacons/apple-targets` 5 |
| `react-native` | `0.88.1` (pinned by Expo) | `mobile` | 0 | — |
| `react` | `19.3.0` (pinned by Expo) | `mobile` | 0 | — |
| `expo-dev-client` | `~58.0.18` | `mobile` | 0 | Custom native code does not run in Expo Go |
| `expo-build-properties` | `~58.0.12` | `mobile` | 0 | Android SDK and iOS `deploymentTarget` 16.0 |
| `@bacons/apple-targets` | `5.0.0` (exact, dev) | `mobile` | 0 / 5 | iOS targets |
| `expo-camera` | `~58.0.14` | `mobile` | 2 | Enrollment QR |
| `hono` | `4.13.17` | `backend` | 3 | Update within `^4.7.0` |
| `ws` | `8.22.2` | `backend` | 3 | Update within `^8.18.0` |
| `org.jetbrains.kotlinx:kotlinx-serialization-json` | `1.9.0` (tests only) | `core-kotlin` | 1 | Read the vectors |
| `junit:junit` | `4.13.2` (tests only) | `core-kotlin` | 1 | Test runner |
| `@peculiar/asn1-android` | `3.0.0` (optional) | `backend` | 6 | Android key attestation |

**Production cryptography: zero dependencies** (`node:crypto`,
`java.security`, CryptoKit).

**Not installed:** `pymacaroons`, `macaroons.js`, Kronos, Kronos-Android,
flutter-kronos, TrueTime, or `expo-app-blocker` as a package.

## 8. Critical path

```mermaid
flowchart LR
  S0[S0 Foundations] --> S1[S1 core-kotlin]
  S1 --> S2[S2 Android]
  S0 --> S3[S3 PII-free backend]
  S3 --> S2
  S0 --> S4[S4 core-swift]
  S0 -.Apple entitlement.-> S5[S5 iOS]
  S4 --> S5
  S3 --> S5
  S2 --> S6[S6 Protection and heartbeat]
  S5 --> S6
  S6 --> S7[S7 Hardening and pilot]
```

- **One person:** 17 to 20 weeks, in the order S0 → S1 → S3 → S2 → S4 → S5 →
  S6 → S7.
- **Decision of 2026-12-04: Android first.** The MVP is Android with direct
  install (D5). The Apple entitlement is requested when S2 closes; since Apple
  takes weeks to approve it, S5 starts at least that much later. S4 (Swift
  core) does not need it and can go earlier.
- **Two people:** 11 to 13 weeks. Person A: S1 → S2. Person B: S3 → S4 → S5.
  Together: S6 and S7.
- The Sprint 3 challenge protocol is defined up front, so Sprints 2 and 5 can
  implement it without waiting.

## 9. Open decisions

| ID | Decision | Recommendation |
|---|---|---|
| D1 | Rename `android/` → `mobile/` | Yes, in Sprint 0, before adding iOS |
| D2 | Aula Foco license | **Decided (2026-12-04): Apache-2.0.** See [`LICENSE`](../../LICENSE) and [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md). Only patterns are taken from AGPL/GPL repos |
| D3 | iOS authorization mode | `.child` with Family Sharing: the guardian approves from their device and the student cannot remove the app. `.individual` as a fallback, with revocation detection |
| D4 | Immediate iOS commands with the app closed | Silent APNs push, or limit to scheduled locks with `nbf` |
| D5 | Android distribution | **Decided (2026-12-04): direct install (APK) for the MVP.** Onboarding includes the "Allow restricted settings" step (Android 13+); it needs our own signing key kept outside the repo and a download and update channel. Play Store is reconsidered after the pilot |
| D6 | Dynamic attendance QR | Do not add it: it introduces presence data that is not collected today |

## 10. Risks

| Risk | Mitigation |
|---|---|
| Google Play restricts `AccessibilityService` outside accessibility use | Does not affect the MVP: it ships by direct install (D5). If it later goes to Play: Play Console declaration and prominent disclosure in onboarding |
| Google's mandatory developer verification for apps installed outside Play (announced for 2026–2027, rolled out by country) | Before the pilot, confirm whether it applies in the deployment country and, if so, register the developer identity and package name. Without it, certified phones could reject the APK |
| Play Protect may warn about or stop an APK that requests accessibility | Always sign with the same key, explain the warning in onboarding, and test it on the pilot phones |
| Android 16 Advanced Protection mode may disable accessibility services that are not accessibility tools | Detect it and report `ACCESSIBILITY_OFF`; document it for families |
| Vendors that kill background services (Xiaomi, Samsung, …) | Onboarding step 3 and testing on those devices (Sprint 2) |
| `DeviceActivity` requires segments of at least 15 min | Shorter sessions only apply with the app open; the teacher sees it in the acknowledgement |
| Apple review of Screen Time usage | Sprint 5 App Review notes and explicit guardian consent |
| Copying code under an incompatible license | §3 rule and a `THIRD_PARTY_NOTICES.md` review on every PR |
