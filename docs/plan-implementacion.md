# Plan de implementación y ensamblaje técnico

**Documentación:** [Español](plan-implementacion.md) · [English](en/implementation-plan.md)

Estado: propuesta de planificación · 2026-11-08 · Las versiones de dependencias
se verificaron ese día contra npm, Maven Central y la tabla de módulos de Expo
SDK 58.

Este plan toma la matriz de 11 repositorios open-source auditados y la ordena en
sprints técnicos sobre la estructura real de Aula Foco. Cada repositorio se
evaluó contra el [protocolo del núcleo](protocolo-nucleo.md), que es normativo:
cuando una idea de la matriz lo contradice, gana el protocolo y el plan explica
por qué. **Este plan no cambia el protocolo.**

## Índice

1. [Resumen](#1-resumen)
2. [Punto de partida](#2-punto-de-partida)
3. [Veredicto por repositorio](#3-veredicto-por-repositorio)
4. [Por qué no Kronos ni Macaroons](#4-por-qué-no-kronos-ni-macaroons)
5. [Arquitectura objetivo](#5-arquitectura-objetivo)
6. [Sprints](#6-sprints)
7. [Dependencias consolidadas](#7-dependencias-consolidadas)
8. [Ruta crítica](#8-ruta-crítica)
9. [Decisiones abiertas](#9-decisiones-abiertas)
10. [Riesgos](#10-riesgos)

## 1. Resumen

| Capa | Se adopta | Se descarta |
|---|---|---|
| Bloqueo iOS / Android | Estructura de `expo-app-blocker` (MIT) con `@bacons/apple-targets`; onboarding de 3 pasos; checklist de entitlements | La lógica de bloqueo propia de esos repos: la reemplazan `decide()` y `plan()` del núcleo |
| Sincronización y privacidad | Protocolo WebSocket cerrado y mínimo; un dispositivo por alumno; esquema multi-tenant sin PII; cifrado en reposo con `AF_ENCRYPTION_KEY` y `AF_PEPPER_KEY` | QR dinámico de asistencia |
| Reloj y criptografía | Nada nuevo: [`core/src/clock.ts`](../core/src/clock.ts) ya calcula "hora de referencia + monotónico", con atestación **firmada** | Kronos / TrueTime (NTP sin autenticar) y Macaroons (secreto HMAC dentro del teléfono) |

Tres hallazgos cambian el orden del trabajo:

1. **El cliente Android actual no corre en un teléfono.** El núcleo usa
   `node:crypto`, que no existe en Hermes; los módulos Kotlin no están
   registrados; el servicio de accesibilidad nunca se activa (detalle en §2).
2. **El núcleo debe portarse a Kotlin y Swift.** Ya lo exige §13 del protocolo,
   y además el servicio Android y las extensiones iOS tienen que funcionar con
   la app cerrada, sin JavaScript.
3. **El entitlement de Family Controls lo aprueba Apple** y puede tardar
   semanas. Se pide en el Sprint 0 para que no frene el Sprint 5.

## 2. Punto de partida

| Componente | Estado actual | Consecuencia |
|---|---|---|
| `core/` | Referencia TypeScript completa: 56 escenarios, 789 pasos, mutantes. Usa `node:crypto` | No corre en React Native. Se porta en lugar de empaquetarlo |
| [`mobile/src/engine-bridge.ts`](../mobile/src/engine-bridge.ts) | Importa `core` directo; estado solo en memoria; nonce con `Math.random`; `autoTime` cae a `true` si falta; `Env` de respaldo con `performance.now()` | Incumple §6.4 (nonce ≥ 128 bits de un generador criptográfico) y §11 (escritor único, persistencia atómica). Se reemplaza |
| `mobile/modules/*` | Kotlin sin `expo-module.config.json`, `build.gradle` ni `ReactPackage` | Los módulos no se compilan ni se registran |
| [`AulaFocoAccessibilityService.kt`](../mobile/modules/accessibility/android/src/main/java/com/aulafoco/accessibility/AulaFocoAccessibilityService.kt) | `isDeviceLocked` nunca pasa a `true`; exime cualquier paquete cuyo nombre contenga `phone` o `dialer` | El servicio nunca actúa, y sería fácil de evadir (`com.x.phonegame`) |
| [`LockOverlayModule.kt`](../mobile/modules/lock-overlay/android/src/main/java/com/aulafoco/overlay/LockOverlayModule.kt) | `TYPE_APPLICATION_OVERLAY` atado a `currentActivity` | Sin actividad en primer plano no hay overlay; §11 pide `TYPE_ACCESSIBILITY_OVERLAY` |
| [`backend/src/db.ts`](../backend/src/db.ts) | Columna `name` en alumnos, tutores y docentes; claves privadas en texto plano | Contradice "IDs seudónimos opacos" (§4.2) y la checklist de [seguridad](seguridad.md) |
| [`backend/src/ws.ts`](../backend/src/ws.ts) | Identifica al dispositivo por `deviceId` en la URL; el acuse acepta campos libres | Quien conozca un `deviceId` puede leer los tokens de ese alumno y falsificar sus acuses |
| iOS | No existe | Sprints 4 y 5 |
| Expo | SDK 52 / React Native 0.76.7 | Pasar a SDK 58 / RN 0.88.1 antes de agregar targets iOS (`expo-app-blocker` pide Expo ≥ 54) |

## 3. Veredicto por repositorio

**Regla de licencias.** Aula Foco se distribuye bajo Apache-2.0 (decisión D2,
tomada el 2026-12-04). Por eso:

- **MIT / Apache-2.0:** se puede reutilizar código, conservando el aviso en
  `THIRD_PARTY_NOTICES.md`.
- **AGPL-3.0, GPL-3.0, PolyForm Noncommercial o sin licencia:** solo se estudia
  el patrón y se escribe código propio. No se copian fragmentos: AGPL y GPL
  obligarían a publicar Aula Foco bajo esa licencia, PolyForm prohíbe el uso
  comercial y, sin licencia, no hay permiso de uso.

| Repositorio | Licencia · última actividad | Qué tomamos | Veredicto |
|---|---|---|---|
| [`eylonshm/expo-app-blocker`](https://github.com/eylonshm/expo-app-blocker) | MIT · 2026-07 | `targets/` (DeviceActivityMonitor, ShieldAction, ShieldConfiguration) con App Group; en Android, servicio en primer plano, `OverlayManager`, `BootReceiver` y preferencias | **Adoptar la estructura.** No se instala como dependencia: su lógica de bloqueo se reemplaza por el núcleo |
| [`EvanBacon/expo-apple-targets`](https://github.com/EvanBacon/expo-apple-targets) (`@bacons/apple-targets`) | MIT · 2026-11 | Generación de targets iOS desde `expo-target.config.js` | **Adoptar** como dependencia |
| [`autonomous-ai/autonomous-key`](https://github.com/autonomous-ai/autonomous-key) | Sin licencia · 2026-06 | Wizard de 3 pasos para activar accesibilidad y "Permitir ajustes restringidos" en Android 13+ | **Solo patrón** |
| [`slavayosome/papatime-oss`](https://github.com/slavayosome/papatime-oss) | AGPL-3.0 · 2026-06 | Escudos por intervalos; el cliente no puede escribir la política | **Solo patrón.** Coincide con "el backend transporta, el dispositivo decide" |
| [`christianp-622/ScreenBreak`](https://github.com/christianp-622/ScreenBreak) | Sin licencia · 2025-04 | Uso de `FamilyControls`, `ManagedSettings` y `DeviceActivity` en Swift | **Solo patrón** |
| [`Siddhu7007/screen-time-api-agent-skill`](https://github.com/Siddhu7007/screen-time-api-agent-skill) | MIT · 2026-10 | `com.apple.developer.family-controls` en cada target; manejo defensivo de tokens opacos | **Adoptar como checklist** (Sprint 5) |
| [`timelimit/opentimelimit-android`](https://codeberg.org/timelimit/opentimelimit-android) | GPL-3.0 · 2024-12 · **está en Codeberg, no en GitHub** | `AccessibilityService` + `DevicePolicyManager` | **Solo patrón, acotado.** Ver Sprint 6: sin MDM, Device Admin no impide desinstalar |
| [`adambie/screenguard`](https://github.com/adambie/screenguard) | AGPL-3.0 · 2026-10 · Rust | Protocolo WebSocket mínimo; caché offline de la última regla; prohibición de enviar capturas, teclas o archivos | **Solo patrón.** El esquema cerrado se escribe en `backend/src/ws-protocol.ts` |
| [`SayedaHaneen/Smart-Attendance-System`](https://github.com/SayedaHaneen/Smart-Attendance-System) | Sin licencia · 2026-07 · PHP | Un solo dispositivo por alumno | **Adaptar:** el vínculo es una clave de hardware, no un `device_identifier` (se falsifica en un teléfono rooteado). QR dinámico: **descartado** (D6) |
| [`timwonderer/classroom-economy`](https://github.com/timwonderer/classroom-token-hub) | PolyForm Noncommercial 1.0.0 · 2026-11 · **renombrado a `classroom-token-hub`** | Multi-tenant sin PII; claves separadas para cifrado y pepper | **Solo patrón** |
| [`MobileNativeFoundation/Kronos`](https://github.com/MobileNativeFoundation/Kronos), [`lyft/Kronos-Android`](https://github.com/lyft/Kronos-Android), [`hautvfami/flutter-kronos`](https://github.com/hautvfami/flutter-kronos) | Apache-2.0 · 2025-06 / 2023-03 / 2025-11 | La idea de "hora de referencia + uptime monotónico" | **Descartar** (§4). Flutter no se usa en el proyecto |
| [`ecordell/pymacaroons`](https://github.com/ecordell/pymacaroons), [`nitram509/macaroons.js`](https://github.com/nitram509/macaroons.js) | MIT / Apache-2.0 | Caveats del tutor y del docente | **Descartar** (§4) |

## 4. Por qué no Kronos ni Macaroons

### Kronos / TrueTime

- Kronos consulta servidores NTP **sin autenticar**. Con un punto de acceso
  propio, el alumno puede contestar con la hora que quiera y adelantar el fin
  del bloqueo.
- `clock.ts` ya hace lo que Kronos promete, con garantías que Kronos no tiene:
  atestación ES256 con nonce de un solo uso (§6.4), cotas `[lo, hi]` con deriva
  acotada (§6.2), detección de saltos del reloj del sistema (§6.3) y reinicios
  detectados por `bootId` (§6.1).
- **"Si el dispositivo se reinicia, invalidar la caché y exigir
  resincronización"**, tomado al pie de la letra, abre un agujero. Sin hora
  confiable el núcleo devuelve `NO_TRUSTED_TIME` y **no bloquea**: reiniciar en
  modo avión desbloquearía el teléfono (QA-05). El protocolo ya lo resuelve
  mejor. Tras un reinicio conserva `lo` (con a lo sumo 10 min de uptime
  acreditados) y descarta `hi` y la sincronización pendiente. El bloqueo vuelve
  en el primer `observe` y termina a las 13:00 más el tiempo apagado. La
  resincronización se fuerza en cuanto vuelve la red.
- **Kill-switch de las 13:00 sin conexión:** ya lo garantizan la ventana del
  tutor y el `exp` de la sesión (§9), y lo prueban los vectores `qa03-*`. Lo
  que falta es nativo: aplicar el fin del tramo con la app cerrada (Sprints 2 y
  5).

### Macaroons

- Un macaroon se verifica recalculando la cadena HMAC desde la **clave raíz**.
  Para validarlo en el teléfono, esa clave tiene que estar en el teléfono, y
  quien la extraiga de la app puede fabricar autorizaciones de tutor y órdenes
  docentes para cualquier alumno. El protocolo lo prohíbe: "el teléfono del
  alumno solo guarda claves públicas" (§3), y [seguridad](seguridad.md) excluye
  HS256 y claves privadas dentro de la app.
- El caveat de tercera parte (docente) agrega otro secreto compartido entre el
  docente y el emisor.
- El backend es Node.js, no Python: `pymacaroons` no aplica.
- La semántica buscada ya existe con firmas asimétricas:

| Pedido en la matriz | Equivalente en Aula Foco |
|---|---|
| Caveat de primera parte del tutor: ventana 8:00–13:00 | `af-grant+jws` con `windows` en UTC, firmado por el tutor (§4.3, §7) |
| Caveat de tercera parte del docente | `af-cmd+jws` firmado por un docente del padrón del aula (§5.4) |
| Verificador HMAC ligero en el teléfono | `ingest` / `decide` portados a Kotlin y Swift, con `java.security` y CryptoKit (sin dependencias) |
| El cliente solo lee el estado de la nube | El teléfono no firma nada que afecte a otros; su credencial solo permite recibir tokens, pedir hora y enviar acuses (Sprint 3) |

## 5. Arquitectura objetivo

```mermaid
flowchart LR
  subgraph WEB[web/ · PWA]
    TUT[Tutor<br/>af-grant / af-revoke]
    DOC[Docente<br/>af-cmd]
    ADM[Escuela<br/>padrones + QR]
  end
  subgraph BE[backend/ · Node 22 + SQLite]
    API[HTTP Hono]
    WSP[ws-protocol.ts<br/>esquema cerrado]
    AUTH[auth/device.ts<br/>desafío firmado]
    SEC[secrets.ts<br/>cifrado + pepper]
  end
  subgraph AND[mobile/ · Android]
    FGS[EnforcementService] --> STK[EngineStore<br/>core-kotlin]
    STK --> ACC[AccessibilityService<br/>+ overlay]
    STK --> ALR[PlanAlarms<br/>monotónicas]
  end
  subgraph IOS[mobile/ · iOS]
    MOD[EnforcementModule] --> STS[EngineStore<br/>core-swift]
    STS -->|plan.json en App Group| DAM[DeviceActivityMonitor]
    DAM --> SHC[ShieldConfiguration]
    DAM --> SHA[ShieldAction]
  end
  VEC[(core/vectors<br/>conformance.json)]
  WEB -->|JWS ES256| API
  WSP <-->|tokens · acuses| FGS
  WSP <-->|tokens · acuses| MOD
  VEC -.CI.-> STK
  VEC -.CI.-> STS
```

Reglas de conexión:

- **JavaScript no decide.** La interfaz React Native habla con un módulo nativo
  `EnforcementModule` (misma API en Android e iOS): `enroll(qr)`, `getStatus()`,
  `onboardingChecks()` y el evento `onDecision`.
- **Un escritor único por plataforma.** `EngineStore` serializa toda llamada al
  núcleo: lee el estado, lee el `Env` en ese momento, llama al núcleo y persiste
  de forma atómica (§11).
- **Android** mantiene el WebSocket desde un servicio en primer plano, así las
  órdenes llegan con la app cerrada.
- **iOS** no puede mantener un WebSocket en segundo plano. La extensión
  `DeviceActivityMonitor` aplica un plan precalculado y **no verifica firmas**
  (§11). Las órdenes inmediatas con la app cerrada requieren push silenciosa
  (D4); los bloqueos planificados con `nbf` funcionan siempre.
- **Los vectores de conformidad son el contrato.** Kotlin y Swift pasan el
  100 % en CI, igual que la referencia TypeScript.

## 6. Sprints

Las duraciones son estimaciones para una persona. La §8 muestra qué puede
hacerse en paralelo.

### Sprint 0 — Fundaciones y trámites (1 semana)

**Objetivo.** Dejar listo lo que bloquea a los demás sprints: entitlement de
Apple, licencia, Expo 58 y CI.

**Avance (2026-12-04).** Licencia (D2), CI, `android/` → `mobile/` (D1) y Expo 58
(RN 0.88.1, React 19.3, TypeScript 6) hechos. El pedido del entitlement
de Apple se **posterga** hasta tener Android funcionando (después del S2): se
prioriza Android y el MVP no incluye iOS.

| Archivo / tarea | Acción | Para qué |
|---|---|---|
| Portal de Apple Developer | Pedir *Family Controls (Distribution)* para `com.aulafoco.student` y cada extensión: `.DeviceActivityMonitor`, `.ShieldConfiguration`, `.ShieldAction`. Crear el App Group `group.com.aulafoco.student` | Ruta crítica del Sprint 5 |
| `android/` → `mobile/` | `git mv` (D1) | La app Expo pasa a tener iOS y Android |
| `package.json` (raíz) | Modificar | `test:android` → `test:mobile`, `dev:mobile`, etc. |
| `mobile/package.json` | Modificar | Expo 58 |
| `mobile/app.json` | Modificar | `ios.bundleIdentifier`, `ios.appleTeamId`, App Group en `ios.entitlements`, plugins `@bacons/apple-targets` y `expo-build-properties` |
| `.github/workflows/ci.yml` | Nuevo | Jobs `core`, `backend`, `web`; lugar reservado para `core-kotlin` y `core-swift` |
| `LICENSE`, `THIRD_PARTY_NOTICES.md` | Nuevos | D2 y avisos MIT de lo reutilizado |

**Dependencias.**

```bash
cd mobile
npm install expo@~58.0.23
npx expo install --fix
npx expo install expo-dev-client expo-build-properties
npm install --save-dev --save-exact @bacons/apple-targets@5.0.0
npx expo-doctor
```

`npx expo install --fix` lleva `react-native` a 0.88.1 y `react` a 19.3.0.

**Criterio de salida.**

- [ ] Entitlement pedido y App Group creado. *Postergado: se pide al cerrar el S2.*
- [x] `npx expo prebuild --clean` genera Android sin errores (lo verifica el CI). iOS, cuando se retome.
- [x] CI en verde para `core`, `backend`, `web` y `android`, con verificación de licencias.

### Sprint 1 — Núcleo en Kotlin (2–3 semanas)

**Objetivo.** `core-kotlin`, un módulo Kotlin/JVM puro, pasa el 100 % de los
vectores, incluido el `digest` de cada paso.

| Archivo | Equivale a | Notas |
|---|---|---|
| `core-kotlin/settings.gradle.kts`, `build.gradle.kts`, `gradle/wrapper/*` | — | Sin dependencias Android: se prueba con `./gradlew test`, sin SDK |
| `src/main/kotlin/com/aulafoco/core/Base64Url.kt` | `base64url.ts` | Base64url canónico (§4.1) |
| `CanonicalJson.kt` | `canonical-json.ts` | Parser propio. No validar con `org.json` ni kotlinx: reordenan claves y convierten números |
| `Jwk.kt`, `Jws.kt` | `jwk.ts`, `jws.ts` | `KeyFactory("EC")`, `Signature("SHA256withECDSA")`, conversión P1363 ↔ DER, huella RFC 7638 |
| `Schema.kt`, `Types.kt`, `Policy.kt` | `schema.ts`, `types.ts`, `policy.ts` | Regex con `matches()` sobre la cadena completa (§4.2) |
| `Clock.kt`, `Intervals.kt` | `clock.ts`, `intervals.ts` | Aritmética en `Long`; fórmula de deriva sin desbordes (§6.2) |
| `Authorization.kt`, `Engine.kt` | `authorization.ts`, `engine.ts` | `createDeviceState`, `observe`, `beginTimeSync`, `ingest`, `decide`, `plan`, todas puras |
| `Digest.kt` | `digest.ts` | Resumen normativo del estado, SHA-256 |
| `src/test/kotlin/com/aulafoco/core/ConformanceTest.kt` | `vectors.test.ts` | Recorre los 56 escenarios / 789 pasos de `../core/vectors/conformance.json` |
| `.github/workflows/ci.yml` | — | Job `core-kotlin` |

**Dependencias.** En producción, ninguna (`java.security`, `java.util.Base64`).
Solo para pruebas: `org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0`
(leer los vectores) y `junit:junit:4.13.2`. El plugin Kotlin usa la misma
versión que fije Expo SDK 58 en el `android/build.gradle` generado, para no
mezclar compiladores. JDK 17 o superior.

**Conexiones.** En el Sprint 2, el config plugin agrega
`include(":core-kotlin")` al `settings.gradle` generado y el módulo Expo lo
declara como `implementation project(":core-kotlin")`.

**Criterio de salida.**

- [x] 100 % de los vectores con `expect` y `digest` idénticos (56 escenarios, 789 pasos).
- [x] `npm run mutants` en `core/` sigue detectando todos los mutantes.

**Avance (2026-12-04).** Hecho. Kotlin 2.2.0 y Gradle 9.4.1, las mismas versiones que
Expo SDK 58. La política quedó en `PolicyDefaults.kt` porque el tipo `Policy` vive en
`Types.kt`. Cinco mutantes manuales del port (deriva, revocación retenida, orden de
claves del JSON, punto fuera de la curva y fin del bloqueo) hacen fallar entre 1 y 169
pasos. El CI corre el job `core-kotlin`.

### Sprint 2 — Aplicación del bloqueo en Android (3 semanas)

**Objetivo.** El teléfono bloquea y desbloquea con la app cerrada, tras
reiniciar y sin red, según `decide()` de `core-kotlin`.

**Referencias.** `expo-app-blocker` (servicio, overlay, receptor de arranque),
`autonomous-key` (onboarding), `opentimelimit-android` (patrón de accesibilidad).

Archivos en `mobile/modules/aulafoco-enforcement/`:

| Archivo | Acción | Qué hace |
|---|---|---|
| `expo-module.config.json`, `android/build.gradle` | Nuevos | Registra el módulo (hoy los módulos no están enlazados) y depende de `:core-kotlin` |
| `android/src/main/AndroidManifest.xml` | Nuevo | Servicio, receptores, `directBootAware` |
| `.../EngineStore.kt` | Nuevo | Escritor único (executor serial): estado → `Env` → núcleo → `AtomicFile` en *device-protected storage* (§11) |
| `.../EnvReader.kt` | Reemplaza `DeviceEnvModule.kt` | `elapsedRealtime`, `BOOT_COUNT`, `currentTimeMillis`, `AUTO_TIME`. Ante un error lanza excepción: nada de valores inventados |
| `.../EnforcementService.kt` | Nuevo | Servicio en primer plano: WebSocket (OkHttp, ya incluido en React Native); `beginTimeSync` cada ≤ 5 min con nonce de `SecureRandom` (≥ 128 bits); `observe` cada ≤ 60 s mientras haya sesiones; acuses |
| `.../AulaFocoAccessibilityService.kt` | Reescribe | Lee la última decisión de `EngineStore` y muestra el overlay `TYPE_ACCESSIBILITY_OVERLAY`. Exime solo al marcador por defecto (`TelecomManager.getDefaultDialerPackage()`), a la propia app y a la llamada de emergencia. Mantiene `canRetrieveWindowContent="false"`: nunca lee contenido de pantalla |
| `.../LockOverlay.kt` | Reemplaza `LockOverlayModule.kt` | Motivo, hasta qué hora, emergencias y llamada a los tutores (§11) |
| `.../SystemEventsReceiver.kt` | Nuevo | `LOCKED_BOOT_COMPLETED`, `BOOT_COMPLETED`, `TIME_SET` y `TIMEZONE_CHANGED` desde el manifiesto; `SCREEN_ON`, `USER_PRESENT` y `ACTION_SHUTDOWN` registrados por el servicio. Todos llaman a `observe` |
| `.../PlanAlarms.kt` | Nuevo | Alarma inexacta `ELAPSED_REALTIME_WAKEUP` en `nextChangeAt`, convertido a tiempo monotónico: no depende del reloj del sistema |
| `.../DeviceKey.kt` | Nuevo | Par P-256 no exportable en Android Keystore (StrongBox si existe, si no TEE). Firma el desafío del Sprint 3 |
| `.../EnforcementModule.kt` | Nuevo | API JavaScript (Expo Modules) descrita en §5 |
| `mobile/src/screens/OnboardingScreen.tsx` | Nuevo | Wizard de 3 pasos. **1)** Qué hace la app y qué autorizó el tutor. **2)** Activar accesibilidad; en Android 13+ instalado fuera de Play, guiar a *Info de la app → ⋮ → Permitir ajustes restringidos*. **3)** Notificaciones, excepción de batería y verificación final |
| `mobile/src/engine-bridge.ts` | Reescribe | Cliente fino del módulo nativo. Se eliminan el import de `core` y el `Env` de respaldo |
| `mobile/plugins/withAulaFocoNative.js` | Modifica | `foregroundServiceType="specialUse"` (Android 14+), receptores, `include(":core-kotlin")` |
| `mobile/modules/{device-env,lock-overlay,accessibility}` | Elimina | Reemplazados por `aulafoco-enforcement` |

**Permisos.** Se agregan `FOREGROUND_SERVICE_SPECIAL_USE`,
`RECEIVE_BOOT_COMPLETED`, `POST_NOTIFICATIONS` y `CAMERA` (escanear el QR de
enrolamiento). Se quita `SYSTEM_ALERT_WINDOW`, que el overlay de accesibilidad
no necesita. **No se usa `UsageStatsManager`:** el evento de accesibilidad ya
da el paquete en primer plano, mientras que `PACKAGE_USAGE_STATS` expone el
historial de uso del alumno.

**Dependencias.**

```bash
cd mobile
npx expo install expo-camera
```

**Conexiones.** WebSocket → `EnforcementService` → `EngineStore.ingest` →
`decide` → (a) overlay de accesibilidad, (b) `PlanAlarms`, (c) acuse al
backend, (d) evento `onDecision` para la interfaz.

**Criterio de salida** (en teléfonos físicos: Android 13, 14, 15 y 16, al menos
un Samsung y un Xiaomi):

- [ ] Bloquea con la app cerrada desde recientes.
- [ ] Reinicio en modo avión: el bloqueo vuelve y termina a las 13:00 más el
      tiempo apagado (QA-05).
- [ ] Cambiar hora o zona horaria no adelanta el desbloqueo (QA-04).
- [ ] La llamada de emergencia y la llamada a los tutores siempre funcionan.

**Avance (2026-12-04).** Código completo y el APK compila; los cuatro criterios de
arriba requieren teléfonos físicos y quedan como checklist en el PR. Diferencias con
la tabla:

- `core-kotlin` se compila dentro del módulo con un `srcDir` en lugar de
  `include(":core-kotlin")`: evita sumar un subproyecto JVM (y su plugin de Kotlin)
  al build de Android.
- El servicio, los receptores y el servicio de accesibilidad se declaran en el
  `AndroidManifest.xml` del módulo, que Android fusiona solo: el config plugin
  `withAulaFocoNative.js` se eliminó. Permisos y `SYSTEM_ALERT_WINDOW` bloqueado,
  en `app.json`.
- La pantalla de pausa no exime a la propia app (sus eventos se ignoran para que
  no titile); exime el marcador por defecto, `com.android.phone`,
  `com.android.server.telecom` y `com.android.systemui`.
- Llamar a los tutores abre el marcador sin número: el servidor no guarda
  teléfonos (cero datos personales).
- El estado se persiste con `StateCodec` (en `core-kotlin`), que se prueba contra
  los 789 pasos de los vectores.
- `core-kotlin` pasó a ser portable a Android: base64url propio, firmas DER con
  `SHA256withECDSA` y parámetros de P-256 como constantes (`SHA256withECDSAinP1363Format`
  y `java.util.Base64` no existen en Android).
- MVP: `usesCleartextTraffic` para hablar con el servidor de desarrollo por HTTP.

### Sprint 3 — Backend sin PII, cifrado y credencial de dispositivo (2 semanas)

**Objetivo.** El backend no guarda datos personales, cifra lo sensible y solo
acepta dispositivos que prueban tener su clave de hardware.

**Referencias.** `classroom-economy` (multi-tenant sin PII, claves separadas),
`screenguard` (protocolo mínimo), `Smart-Attendance-System` (un dispositivo por
alumno).

| Archivo | Acción | Qué hace |
|---|---|---|
| `backend/src/migrate.ts`, `backend/src/migrations/0001_base.sql`, `0002_zero_pii.sql` | Nuevos | Migraciones versionadas con `PRAGMA user_version`. `0002` elimina `name` de `students`, `guardians` y `classroom_teachers`; agrega `device_key_jwk` y `device_key_kid` |
| `backend/src/crypto/secrets.ts` | Nuevo | Carga `AF_ENCRYPTION_KEY` y `AF_PEPPER_KEY` (32 bytes en base64url cada una, distintas entre sí). Sin ellas el servidor no arranca fuera de desarrollo. `seal` / `open` con AES-256-GCM |
| `backend/src/crypto/pseudonym.ts` | Nuevo | `studentId = "s" + base64url(HMAC-SHA256(pepper, schoolId ‖ idInterno))`, recortado a 22 caracteres. El ID interno de la escuela se usa y se descarta |
| `backend/src/keys.ts` | Modifica | Claves privadas de escuela y de tiempo selladas con `AF_ENCRYPTION_KEY` hasta pasar a KMS (Sprint 7) |
| `backend/src/auth/device.ts` | Nuevo | Un dispositivo por alumno. En el enrolamiento presencial el teléfono envía su JWK pública de hardware. El WebSocket abre con un desafío (nonce) que el teléfono firma en ES256. Re-enrolar exige QR presencial y revoca la clave anterior |
| `backend/src/auth/operators.ts` | Nuevo | Tutores y docentes ya tienen claves ES256: inicio de sesión por desafío firmado, sin contraseñas ni email |
| `backend/src/ws-protocol.ts` | Nuevo | Esquema cerrado. Servidor → teléfono: `challenge`, `sync`, `token`, `pong`. Teléfono → servidor: `auth`, `ack {locked, reason, lockedUntil, quality}`, `ping`. Claves exactas, enums, ≤ 1 KB. Cualquier otro mensaje cierra con `4002` |
| `backend/src/ws.ts` | Modifica | `maxPayload: 4096`; la identidad sale de la clave, no de la URL; el acuse ya no lleva `studentId` |
| `backend/src/middleware/rate-limit.ts` | Nuevo | Cubeta de tokens por IP y por clave |
| `backend/test/zero-pii.test.ts` | Nuevo | Recorre `PRAGMA table_info` y falla si aparece una columna prohibida (`name`, `email`, `phone`, `dni`, `lat`, `lng`, `address`, …) |
| `backend/test/ws-protocol.test.ts` | Nuevo | Rechaza campos desconocidos, binarios y cualquier intento de enviar capturas, teclas o archivos |
| `web/src/views/*.tsx` | Modifica | Los nombres visibles viven solo en el navegador del docente o tutor: el portal escolar genera un archivo local de alias al enrolar |
| `docs/api-backend.md`, `docs/seguridad.md` | Modifica | Autenticación nueva y tabla de datos tratados |

**Dependencias.** Ninguna nueva: `node:crypto` y `node:sqlite` cubren cifrado,
HMAC y firmas. Actualización dentro del rango actual:

```bash
cd backend
npm update hono ws   # hono 4.13.17, ws 8.22.2
```

**Conexiones.** `DeviceKey` (Sprints 2 y 5) ↔ `auth/device.ts`. Los motivos del
acuse son los de `decide()` más los de plataforma: `ACCESSIBILITY_OFF`,
`PLATFORM_AUTH_REVOKED` y `PROTECTION_DISABLED`.

**Criterio de salida.**

- [x] `zero-pii.test.ts` en verde.
- [x] Sin `AF_ENCRYPTION_KEY` o `AF_PEPPER_KEY` el servidor no arranca.
- [x] El WebSocket rechaza conexiones sin desafío firmado.
- [x] Un segundo teléfono para el mismo alumno es rechazado sin QR presencial.

**Avance (2026-12-04).** Hecho, con dos diferencias respecto de la tabla: las
migraciones son TypeScript (`src/migrate.ts`) en lugar de archivos `.sql`, porque
la 0002 también sella las claves existentes; y las rutas se arman con un
contexto (`src/app.ts`) en lugar de singletons, para levantar servidores reales
en las pruebas. La administración escolar sigue sin autenticación. La app
móvil queda incompatible hasta el Sprint 2 (necesita `DeviceKey`).

### Sprint 4 — Núcleo en Swift (2–3 semanas)

**Objetivo.** `core-swift`, un paquete SwiftPM, pasa el 100 % de los vectores.

| Archivo | Notas |
|---|---|
| `core-swift/Package.swift` | `swift-tools-version: 5.9`; iOS 16 y macOS 13; sin dependencias |
| `core-swift/Sources/AulaFocoCore/*.swift` | Los mismos 12 archivos que en Kotlin |
| Criptografía | CryptoKit: `P256.Signing.PublicKey(x963Representation:)` con `0x04 ‖ x ‖ y`; `P256.Signing.ECDSASignature(rawRepresentation:)` acepta directamente los 64 bytes `r ‖ s` de §4.1; `SHA256` |
| JSON | Parser propio. No validar con `JSONSerialization` ni `JSONDecoder`: convierten enteros a `Double` y no preservan el orden |
| Regex | `wholeMatch` sobre la cadena completa (§4.2) |
| `Tests/AulaFocoCoreTests/ConformanceTests.swift` | Lee `conformance.json` como recurso; CI lo copia desde `core/vectors/` |
| `.github/workflows/ci.yml` | Job `core-swift` en `macos-latest`: `swift test` |

**Dependencias.** Ninguna.

**Criterio de salida.**

- [ ] 100 % de los vectores con `expect` y `digest` idénticos.

### Sprint 5 — iOS: app y tres extensiones (3–4 semanas)

**Requisitos previos.** Entitlement aprobado (Sprint 0) y un iPhone físico: las
APIs de Screen Time no funcionan en el simulador.

**Referencias.** `expo-app-blocker` (`targets/`), `@bacons/apple-targets`,
`papatime-oss` y `ScreenBreak` (patrones Swift), `screen-time-api-agent-skill`
(checklist).

| Archivo | Qué hace |
|---|---|
| `mobile/targets/DeviceActivityMonitor/expo-target.config.js` | `type: "device-activity-monitor"`, `deploymentTarget: "16.0"`, frameworks `DeviceActivity`, `ManagedSettings` y `FamilyControls`, entitlements de Family Controls y App Group |
| `mobile/targets/DeviceActivityMonitor/DeviceActivityMonitorExtension.swift` | `intervalDidStart` aplica el escudo e `intervalDidEnd` lo quita. Lee `plan.json` del App Group. **No importa el núcleo ni verifica firmas** (límite de ~6 MB, §11) |
| `mobile/targets/ShieldConfiguration/expo-target.config.js`, `ShieldConfigurationExtension.swift` | `type: "shield-config"`. Muestra motivo, hasta qué hora y cómo pedir ayuda (§11) |
| `mobile/targets/ShieldAction/expo-target.config.js`, `ShieldActionExtension.swift` | `type: "shield-action"`. Los botones nunca desbloquean: cierran la app bloqueada o muestran una notificación que abre Aula Foco para pedir ayuda |
| `mobile/modules/aulafoco-enforcement/ios/AulaFocoEnforcement.podspec` | Incluye las fuentes de `core-swift/Sources/AulaFocoCore` (validar el enlace al inicio del sprint) |
| `.../ios/EnforcementModule.swift` | La misma API JavaScript que Android |
| `.../ios/EngineStore.swift` | Escritor único (cola serial); archivo del App Group con `NSFileProtectionCompleteUntilFirstUserAuthentication` y escritura atómica |
| `.../ios/EnvReader.swift` | `mach_continuous_time`, `kern.bootsessionuuid` (nunca `kern.boottime`); `autoTime = true` solo si se aplicó `requireAutomaticDateAndTime` |
| `.../ios/ScheduleBuilder.swift` | `plan(horizonte)` → `DeviceActivitySchedule` de al menos 15 min; `stopMonitoring` antes de reprogramar; escribe `plan.json` |
| `.../ios/ShieldStore.swift` | `ManagedSettingsStore`: escudo por categorías y `dateAndTime.requireAutomaticDateAndTime = true` |
| `.../ios/Authorization.swift` | `AuthorizationCenter.shared.requestAuthorization(for:)` según D3 |
| `.../ios/DeviceKey.swift` | `SecureEnclave.P256.Signing.PrivateKey` para el desafío del Sprint 3 |
| `mobile/app.json` | App Group en `ios.entitlements`; `expo-build-properties` con `ios.deploymentTarget: "16.0"` |

**Checklist de entitlements y tokens.**

- [ ] `com.apple.developer.family-controls` en la app **y en cada extensión**.
- [ ] El mismo App Group en los cuatro targets.
- [ ] `FamilyActivitySelection` se guarda solo en el App Group y nunca se envía
      al backend. Si no se puede decodificar (reinstalación, actualización de
      iOS), se vuelve a pedir la selección en lugar de fallar.
- [ ] Las extensiones no hacen trabajo pesado ni usan la red. Ante un error,
      dejan el escudo como estaba y registran el problema localmente.
- [ ] Notas para App Review: por qué se usa Screen Time, quién consiente (el
      tutor) y qué datos no se recolectan.

**Dependencias.** Las del Sprint 0 (`@bacons/apple-targets@5.0.0`,
`expo-build-properties`). Ninguna nueva.

**Conexiones.** `EnforcementModule` → `EngineStore` (`core-swift`) → `plan()` →
`ScheduleBuilder` → `plan.json` en el App Group → `DeviceActivityMonitor` →
`ManagedSettingsStore` → `ShieldConfiguration` / `ShieldAction`.

**Criterio de salida** (iPhone físico):

- [ ] Con la app cerrada, el escudo se aplica a las 8:00 y se quita a las 13:00.
- [ ] El alumno no puede cambiar la hora manualmente.
- [ ] Teléfono y llamadas de emergencia siempre accesibles (QA-08).

### Sprint 6 — Protección con consentimiento y heartbeat (2 semanas)

**Objetivo.** Que desinstalar o desactivar la app sea **visible**, sin MDM. El
protocolo lo plantea así (§2): "la manipulación es visible, no imposible".

| Archivo | Qué hace |
|---|---|
| `backend/src/heartbeat.ts` | Durante una sesión, un dispositivo sin acuse por más de 2 min pasa a "sin señal" |
| `web/src/views/TeacherView.tsx` | Muestra "sin señal", `ACCESSIBILITY_OFF`, `PLATFORM_AUTH_REVOKED` y `PROTECTION_DISABLED` |
| `web/src/views/TutorView.tsx` | Interruptor opcional "protección adicional contra desinstalación" |
| `mobile/modules/aulafoco-enforcement/android/.../AulaFocoDeviceAdminReceiver.kt`, `res/xml/device_admin.xml` | Device Admin **opcional y sin políticas**, activado por el alumno con consentimiento del tutor. `onDisableRequested` avisa y `onDisabled` envía `PROTECTION_DISABLED` |
| `mobile/modules/aulafoco-enforcement/ios/Authorization.swift` | Observa `authorizationStatus`; si se revoca, envía `PLATFORM_AUTH_REVOKED` |

**Límite de `DevicePolicyManager`.** Un Device Admin común no impide
desinstalar: obliga a desactivarlo antes, y eso se detecta. Bloquear la
desinstalación (`setUninstallBlocked`) exige Device Owner o Profile Owner, es
decir, MDM, que queda fuera del alcance de un BYOD con consentimiento. En iOS,
la autorización `.child` ya impide borrar la app sin el tutor.

**Dependencias.** Opcional, solo si se incorpora la atestación de claves
Android: `@peculiar/asn1-android@3.0.0` en el backend.

**Criterio de salida.**

- [ ] Desinstalar, forzar detención o desactivar la accesibilidad aparece en la
      consola docente en menos de 3 min.

**Avance (2026-12-21, Android).** Implementados `backend/src/heartbeat.ts`
(`no_signal` > 2 min), `AulaFocoDeviceAdminReceiver.kt` opcional y sin
políticas (`PROTECTION_DISABLED`), interruptor voluntario en `TutorView.tsx` y
visualización de `Sin señal (> 2 min)` y `PROTECTION_DISABLED` en
`TeacherView.tsx`. Pendientes: `Authorization.swift` (iOS, Sprint 5) y
validación física en Android 13–16 (< 3 min).

### Sprint 7 — Endurecimiento y piloto (2 semanas o más)

Pendientes de la checklist de [seguridad](seguridad.md):

- [x] Autenticación de administración (`AF_ADMIN_TOKEN` + sesiones ES256
      `role: 'admin'` aisladas por `schoolId`), `AF_REQUIRE_TLS=1` / HSTS,
      `AF_TRUST_PROXY=1`, encabezados de seguridad, `X-Request-Id` y logs JSON
      (`AF_LOG_JSON=1`).
- [x] `usesCleartextTraffic: false` por defecto en `mobile/app.json` (dev con
      `AF_ALLOW_CLEARTEXT=1` en `mobile/app.config.js`).
- [x] Auditoría encadenada por hash (`audit_log`, `GET /api/schools/:schoolId/audit`).
- [x] Backups cifrados con restauración verificada (`scripts/backup-db.mjs`) y
      script de prueba de carga (`scripts/load-test.mjs`).
- [ ] Claves de escuela y de tiempo en KMS/HSM (reemplaza el sellado del Sprint 3).
- [ ] Despliegue HTTPS/WSS real, APK release firmado fuera del repo y prueba de
      carga de 1 000 teléfonos en el servidor objetivo.
- [ ] Revisión de privacidad y legal conforme a la normativa local de protección
      de datos personales.
- [ ] Piloto en un aula durante dos semanas con la checklist QA-01 a QA-08.

## 7. Dependencias consolidadas

Verificadas el 2026-11-08. Los paquetes Expo se instalan con `npx expo install`,
que fija la versión compatible con el SDK.

| Paquete | Versión | Dónde | Sprint | Para qué |
|---|---|---|---|---|
| `expo` | `~58.0.23` | `mobile` | 0 | SDK compatible con `@bacons/apple-targets` 5 |
| `react-native` | `0.88.1` (fijado por Expo) | `mobile` | 0 | — |
| `react` | `19.3.0` (fijado por Expo) | `mobile` | 0 | — |
| `expo-dev-client` | `~58.0.18` | `mobile` | 0 | El código nativo propio no corre en Expo Go |
| `expo-build-properties` | `~58.0.12` | `mobile` | 0 | SDK de Android y `deploymentTarget` 16.0 de iOS |
| `@bacons/apple-targets` | `5.0.0` (exacta, dev) | `mobile` | 0 / 5 | Targets iOS |
| `expo-camera` | `~58.0.14` | `mobile` | 2 | QR de enrolamiento |
| `hono` | `4.13.17` | `backend` | 3 | Actualización dentro de `^4.7.0` |
| `ws` | `8.22.2` | `backend` | 3 | Actualización dentro de `^8.18.0` |
| `org.jetbrains.kotlinx:kotlinx-serialization-json` | `1.9.0` (solo tests) | `core-kotlin` | 1 | Leer los vectores |
| `junit:junit` | `4.13.2` (solo tests) | `core-kotlin` | 1 | Runner de pruebas |
| `@peculiar/asn1-android` | `3.0.0` (opcional) | `backend` | 6 | Atestación de claves Android |

**Criptografía en producción: cero dependencias** (`node:crypto`,
`java.security`, CryptoKit).

**No se instalan:** `pymacaroons`, `macaroons.js`, Kronos, Kronos-Android,
flutter-kronos, TrueTime ni `expo-app-blocker` como paquete.

## 8. Ruta crítica

```mermaid
flowchart LR
  S0[S0 Fundaciones] --> S1[S1 core-kotlin]
  S1 --> S2[S2 Android]
  S0 --> S3[S3 Backend sin PII]
  S3 --> S2
  S0 --> S4[S4 core-swift]
  S0 -.entitlement de Apple.-> S5[S5 iOS]
  S4 --> S5
  S3 --> S5
  S2 --> S6[S6 Protección y heartbeat]
  S5 --> S6
  S6 --> S7[S7 Endurecimiento y piloto]
```

- **Una persona:** 17 a 20 semanas, en el orden S0 → S1 → S3 → S2 → S4 → S5 →
  S6 → S7.
- **Decisión del 2026-12-04: Android primero.** El MVP es Android con
  instalación directa (D5). El entitlement de Apple se pide al cerrar el S2;
  como Apple tarda semanas en aprobarlo, el S5 empieza como mínimo ese tiempo
  después. El S4 (núcleo en Swift) no lo necesita y puede avanzar antes.
- **Dos personas:** 11 a 13 semanas. Persona A: S1 → S2. Persona B: S3 → S4 →
  S5. Juntas: S6 y S7.
- El protocolo del desafío del Sprint 3 se define al comienzo, para que los
  Sprints 2 y 5 lo implementen sin esperar.

## 9. Decisiones abiertas

| ID | Decisión | Recomendación |
|---|---|---|
| D1 | Renombrar `android/` → `mobile/` | Sí, en el Sprint 0, antes de agregar iOS |
| D2 | Licencia de Aula Foco | **Decidida (2026-12-04): Apache-2.0.** Ver [`LICENSE`](../LICENSE) y [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md). De repos AGPL/GPL solo se toman patrones |
| D3 | Modo de autorización iOS | `.child` con Compartir en familia: el tutor aprueba desde su dispositivo y el alumno no puede quitar la app. `.individual` como alternativa, con detección de revocación |
| D4 | Órdenes inmediatas en iOS con la app cerrada | Push silenciosa por APNs, o limitarse a bloqueos planificados con `nbf` |
| D5 | Distribución Android | **Decidida (2026-12-04): instalación directa (APK) para el MVP.** El onboarding incluye el paso de "Permitir ajustes restringidos" (Android 13+); hace falta una clave de firma propia guardada fuera del repo y un canal de descarga y actualización. Play Store se reevalúa después del piloto |
| D6 | QR dinámico de asistencia | No incorporarlo: agrega un dato de presencia que hoy no se recolecta |

## 10. Riesgos

| Riesgo | Mitigación |
|---|---|
| Google Play restringe `AccessibilityService` fuera de usos de accesibilidad | No afecta al MVP: se distribuye por instalación directa (D5). Si después se publica en Play: declaración en Play Console y aviso destacado en el onboarding |
| Verificación obligatoria de desarrolladores de Google para apps instaladas fuera de Play (anunciada para 2026–2027, con despliegue por país) | Antes del piloto, confirmar si ya rige en el país del despliegue y, si rige, registrar la identidad de desarrollador y el nombre de paquete. Sin eso, los teléfonos certificados podrían rechazar el APK |
| Play Protect puede advertir o frenar un APK que pide accesibilidad | Firmar siempre con la misma clave, explicar la advertencia en el onboarding y probarlo en los teléfonos del piloto |
| El modo de Protección Avanzada de Android 16 puede desactivar servicios de accesibilidad que no son herramientas de accesibilidad | Detectarlo y reportar `ACCESSIBILITY_OFF`; documentarlo para las familias |
| Fabricantes que cierran servicios en segundo plano (Xiaomi, Samsung, …) | Paso 3 del onboarding y pruebas en esos equipos (Sprint 2) |
| `DeviceActivity` exige tramos de al menos 15 min | Las sesiones más cortas solo se aplican con la app abierta; el docente lo ve en el acuse |
| Revisión de Apple del uso de Screen Time | Notas de App Review del Sprint 5 y consentimiento del tutor explícito |
| Copiar código con licencia incompatible | Regla de §3 y revisión de `THIRD_PARTY_NOTICES.md` en cada PR |
