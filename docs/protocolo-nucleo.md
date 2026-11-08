# Protocolo del núcleo de decisión — Aula Foco v1

**Documentación:** [Español](protocolo-nucleo.md) · [English](en/protocol-core.md)

Estado: borrador normativo · Implementación de referencia: [`core/`](../core) (TypeScript) · Vectores: [`core/vectors/conformance.json`](../core/vectors/conformance.json)

Este documento define **cuándo el teléfono del alumno debe estar bloqueado**. Las implementaciones nativas (Swift en iOS, Kotlin en Android) y el backend deben comportarse exactamente igual que la implementación de referencia; los vectores de conformidad son la prueba de eso.

Las palabras DEBE, NO DEBE y PUEDE tienen el sentido de RFC 2119.

---

## 1. Idea en una línea

Un teléfono se bloquea solo si se cumplen **las dos llaves** a la vez, verificadas en el propio teléfono y sin depender de la red:

1. **Llave 1 — Tutor:** una autorización firmada por un tutor del alumno que incluye la hora actual dentro de sus ventanas (p. ej. lun–vie 8:00–13:00), sin oposición de ningún otro tutor.
2. **Llave 2 — Docente:** una orden de bloqueo firmada por un docente del aula del alumno, vigente ahora.

Y la hora "actual" sale de un **reloj confiable** que el alumno no puede adelantar.

## 2. Modelo de amenazas

| Adversario | Qué intenta | Cómo se mitiga en el núcleo |
|---|---|---|
| Alumno (dueño del teléfono) | Desbloquear antes: cambiar hora o zona horaria, reiniciar sin red, reenviar un desbloqueo viejo | Reloj confiable (§6), sesiones con ID y registro de finalizadas (§8) |
| Compañero o tercero en la red | Bloquear teléfonos ajenos, falsificar órdenes | Firmas ES256 verificadas con claves fijadas en el enrolamiento (§4) |
| Docente de otra aula | Bloquear alumnos que no son suyos | Padrón del aula firmado por la escuela (§5.2) |
| Docente fuera de horario | Bloquear a las 14:00 o un sábado | Ventanas firmadas por el tutor (§7) |
| Escuela o servidor | Bloquear sin consentimiento | Solo un tutor puede firmar autorizaciones; la escuela no puede borrar una oposición rotando claves (§7) |

**Supuestos de confianza** (explícitos, a documentar ante escuelas y tutores):

- La **escuela** verifica la identidad de cada tutor (p. ej. DNI contra el legajo) antes de incluir su clave en el padrón. Es el punto más sensible: si la escuela registra una clave falsa como tutor, esa clave puede autorizar. El backend DEBE notificar a los tutores existentes cada cambio del padrón.
- La **autoridad de tiempo** (backend) firma la hora correcta.
- El núcleo **no protege** contra un teléfono con la app modificada, rooteado o con jailbreak, ni contra el modo seguro de Android o `adb`. Eso lo cubren la capa nativa y la detección por heartbeat del servidor (manipulación visible, no imposible).

## 3. Claves y roles

Todas las firmas son **ES256** (ECDSA P-256 con SHA-256), la única curva que puede vivir en hardware en Secure Enclave (iOS), TEE y StrongBox (Android).

| Rol | Firma | Dónde vive la clave privada | Cómo la conoce el teléfono del alumno |
|---|---|---|---|
| Escuela | Padrones de tutores y de aulas | KMS/HSM del backend | Fijada en el enrolamiento presencial (QR) |
| Autoridad de tiempo | Atestaciones de hora | KMS/HSM del backend | Fijada en el enrolamiento presencial |
| Tutor | Autorizaciones y revocaciones | Secure Enclave / StrongBox del teléfono del tutor | Padrón de tutores |
| Docente | Órdenes de bloqueo y desbloqueo | Secure Enclave / StrongBox del dispositivo del docente | Padrón del aula |

El teléfono del alumno **solo guarda claves públicas**. Ninguna clave viene dentro del binario: las dos anclas se cargan en el enrolamiento.

## 4. Formato de los mensajes

### 4.1 Envoltorio JWS

JWS compacto (RFC 7515): `base64url(cabecera).base64url(carga).base64url(firma)`.

- Largo total ≤ `maxTokenLength` caracteres; si no, `TOO_LARGE`.
- base64url **canónico**: alfabeto `A–Z a–z 0–9 - _`, sin `=`, largo mod 4 ≠ 1, y los bits sobrantes del último carácter en cero. Si no, `MALFORMED`.
- Cabecera: **exactamente** `{"alg":"ES256","kid":"…","typ":"…"}` en JSON canónico.
  - `alg` distinto de `ES256` → `UNSUPPORTED_ALG` (incluye `none` y `HS256`).
  - Cualquier otra clave (`jwk`, `jku`, `x5u`, `crit`, …) → `MALFORMED`. Las claves de verificación salen **solo** del estado local.
  - `typ` fuera de la tabla 4.3 → `UNKNOWN_TYPE`.
  - `kid` = huella RFC 7638 (SHA-256, base64url, 43 caracteres) de la clave pública del firmante.
- Firma: 64 bytes `r‖s` (formato IEEE P1363). Android Keystore produce DER: hay que convertir. Si no mide 64 bytes → `MALFORMED`.
- Orden de controles: largo → partes y base64url → cabecera canónica → `alg` → claves de cabecera → `typ` → `kid` → carga canónica → carga es objeto → largo de firma.

### 4.2 JSON canónico

Subconjunto de JCS (RFC 8785). Los bytes firmados DEBEN estar ya en forma canónica; el verificador decodifica, re-serializa y compara byte a byte (si difieren → `NON_CANONICAL`). Esto elimina claves duplicadas, espacios, BOM y ambigüedades numéricas entre plataformas.

- UTF-8 válido, sin BOM.
- Objetos con claves ordenadas por unidades UTF-16, sin espacios.
- Números: **solo enteros** en [−2⁵³+1, 2⁵³−1], sin decimales ni exponente; `-0` se escribe `0`.
- Cadenas con los escapes de `JSON.stringify` de ECMAScript: `\"`, `\\`, `\b \f \n \r \t`, `\u00XX` (hex en minúscula) para el resto de los controles; el resto va literal (incluso `/` y caracteres no ASCII).
- Instantes: milisegundos epoch UTC, enteros ≥ 0. **Nunca** se usan zonas horarias en el teléfono del alumno.
- IDs: `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Son seudónimos opacos; no deben contener nombres ni DNI.

### 4.3 Tipos de mensaje (versión `v: 1`)

| `typ` | Firma | Campos obligatorios | Opcionales |
|---|---|---|---|
| `af-guardians+jws` | Escuela | `v, schoolId, studentId, version, iat, grantPolicy ("any"\|"all"), guardians[1..8]{gid, jwk, status ("active"\|"suspended")}` | — |
| `af-classroom+jws` | Escuela | `v, schoolId, classroomId, version, iat, teachers[0..64]{tid, jwk}, students[0..1000]` | — |
| `af-grant+jws` | Tutor | `v, gid, schoolId, studentId, seq, iat, validFrom, validUntil, windows[[inicio, fin], …]` | `classroomIds[1..64]` |
| `af-revoke+jws` | Tutor | `v, gid, schoolId, studentId, seq, iat` | — |
| `af-cmd+jws` (bloqueo) | Docente | `v, cmdId, schoolId, classroomId, tid, action:"lock", sessionId, iat, exp` | `nbf` |
| `af-cmd+jws` (desbloqueo) | Docente | `v, cmdId, schoolId, classroomId, tid, action:"unlock", sessionId, iat` | — |
| `af-time+jws` | Autoridad de tiempo | `v, t` | `nonce` (`^[A-Za-z0-9_-]{16,128}$`) |

Reglas estructurales (`SCHEMA`):

- Claves desconocidas, campos faltantes o tipos incorrectos.
- `jwk` exactamente `{crv:"P-256", kty:"EC", x, y}` con `x`, `y` de 32 bytes y punto en la curva.
- IDs o claves repetidos dentro de un padrón.
- `version` y `seq` ≥ 1.
- Ventanas: al menos una, cada una con `inicio < fin`, ordenadas y sin superponerse, y todas dentro de `[validFrom, validUntil]`; además `validFrom < validUntil`.
- Bloqueo: `exp > (nbf ?? iat)` y `nbf ≥ iat`.

Las ventanas son **instantes absolutos**: la app del tutor convierte "lun–vie 8 a 13 h" a intervalos UTC para la semana. Así el teléfono del alumno no hace cálculos de zona horaria ni de horario de verano, y cambiar la zona horaria no tiene ningún efecto.

## 5. Reglas de aceptación (`ingest`)

`ingest(estado, env, token)` primero ejecuta `observe` (§6) y luego valida en este orden. Ante el primer fallo devuelve `{ok:false, error}` y el estado observado sin otros cambios.

### 5.1 Padrón de tutores
1. `kid` ≠ huella de la clave de la escuela → `UNKNOWN_SIGNER`. Firma inválida → `BAD_SIGNATURE`. Estructura → `SCHEMA`.
2. `schoolId` o `studentId` distintos de los del enrolamiento → `WRONG_SCOPE`.
3. `version` menor que la guardada → `ROLLBACK`; igual → `no-op` (se conserva el primero recibido); mayor → `roster-updated`.

### 5.2 Padrón de aula
1. Firma de la escuela y estructura como en 5.1. `schoolId` ajeno → `WRONG_SCOPE`. Versión como en 5.1 (`classroom-updated`).
2. El alumno es miembro si su `studentId` figura en `students`.
3. Al actualizar, terminan las sesiones de esa aula si el alumno dejó de ser miembro o si el docente que la abrió (`tid`) ya no figura.

### 5.3 Autorización y revocación del tutor
1. Sin padrón de tutores → `NO_GUARDIAN_ROSTER`.
2. `kid` debe ser la huella de un tutor del padrón (cualquier estado); si no → `UNKNOWN_SIGNER`. Firma → `BAD_SIGNATURE`. Estructura → `SCHEMA`.
3. `gid` distinto del tutor dueño de esa clave → `UNKNOWN_SIGNER`. Escuela o alumno ajenos → `WRONG_SCOPE`.
4. Solo autorizaciones: si `validUntil − validFrom > maxGrantValidityMs`, si hay más de `maxWindowsPerGrant` ventanas o si alguna supera `maxWindowMs` → `POLICY_LIMIT`.
5. Secuencia por tutor: si `seq` es menor que la última guardada → `STALE`. Si es igual, una revocación reemplaza a una autorización; cualquier otro empate es `no-op`. Si es mayor → `statement-recorded`.

La app del tutor DEBE mantener `seq` creciente aunque cambie de teléfono (el backend guarda el último valor).

### 5.4 Orden del docente
1. Sin ningún padrón de aula → `NO_CLASSROOM_ROSTER`. `kid` que no es de ningún docente conocido → `UNKNOWN_SIGNER`. Firma → `BAD_SIGNATURE`. Estructura → `SCHEMA`.
2. `classroomId` sin padrón → `NO_CLASSROOM_ROSTER`. El firmante no figura en esa aula con ese `tid` → `UNKNOWN_SIGNER`. `schoolId` ajeno → `WRONG_SCOPE`.
3. **Desbloqueo:**
   - Si la sesión está vigente: debe ser de la misma aula (si no → `WRONG_SCOPE`); termina y devuelve `session-ended`.
   - Si ya estaba terminada → `no-op`.
   - Si no se conoce: se registra como terminada (`no-op`), para que su bloqueo, si llega después, no se aplique. Se recuerda hasta `ahora + maxClockSkewMs + maxPlanAheadMs + maxSessionMs`.
4. **Bloqueo**, en orden:
   - el alumno no es miembro del aula → `NOT_ENROLLED_IN_CLASSROOM`;
   - la sesión ya terminó → `SESSION_ENDED`;
   - no hay hora confiable → `NO_TRUSTED_TIME`;
   - `exp − (nbf ?? iat) > maxSessionMs` → `POLICY_LIMIT`;
   - `nbf − iat > maxPlanAheadMs` → `POLICY_LIMIT`;
   - `iat > ahora + maxClockSkewMs` → `POLICY_LIMIT`;
   - `exp ≤ ahora` → `EXPIRED`;
   - la sesión ya existe: si es de otra aula → `WRONG_SCOPE`; si `iat` no es mayor que el guardado → `no-op`; si es mayor → `session-updated` (permite extender o re-planificar);
   - hay `maxActiveSessions` sesiones vigentes → `POLICY_LIMIT`;
   - si no → `session-started`.
5. La orden se acepta aunque en ese momento no haya autorización del tutor: la autorización se evalúa al decidir (§9). Así no importa en qué orden lleguen los mensajes.

### 5.5 Atestación de hora
`kid` de la autoridad de tiempo; si no → `UNKNOWN_SIGNER`. Firma → `BAD_SIGNATURE`. Estructura → `SCHEMA`. Se aplica según §6.3 (`time-anchored`).

Tras cualquier `ingest` aceptado se hace mantenimiento:
- Las sesiones con `ahora ≥ exp` pasan a terminadas y se recuerdan hasta su `exp`.
- Se olvidan las terminadas con `ahora ≥ keepUntil`.
- El registro se recorta a las últimas `maxEndedSessions`.

## 6. Reloj confiable

### 6.1 Entradas de la plataforma (`Env`)

| Campo | Android | iOS |
|---|---|---|
| `monoMs` | `SystemClock.elapsedRealtime()` | `mach_continuous_time()` convertido a ms |
| `bootId` | `Settings.Global.BOOT_COUNT` | `sysctl kern.boottime` |
| `wallMs` | `System.currentTimeMillis()` | `Date().timeIntervalSince1970 × 1000` |
| `autoTime` | `Settings.Global.AUTO_TIME == 1` | `true` si se aplicó `ManagedSettings.dateAndTime.requireAutomaticDateAndTime` |

Todos son enteros. Si la plataforma no sabe si la hora es automática, `autoTime` DEBE ser `null`.

### 6.2 Estado y fórmulas

El reloj guarda una **cota inferior** `lo` y, si la hay, una **cota superior** `hi` de la hora real, como anclas `(t, mono)`:

```
deriva(Δ) = ⌊(Δ·ppm + 999 999) / 1 000 000⌋          (= ⌈Δ·ppm/10⁶⌉, aritmética entera)
lo(ahora) = lo.t + Δ − deriva(Δ)        hi(ahora) = hi.t + Δ + deriva(Δ)        Δ = max(0, monoMs − ancla.mono)
```

La hora real **siempre** está en `[lo, hi]`. El alumno no puede mover `lo` hacia adelante: solo la mueve una atestación firmada.

### 6.3 Sincronización

- **Precisa:** `beginTimeSync(nonce)` anota `(nonce, bootId, mono₀)`. Si llega una atestación con ese nonce en el mismo arranque y `rtt = mono − mono₀ ∈ [0, maxSyncRttMs]`, entonces la hora real está en `[t, t + rtt]`:
  - `lo` se conserva si ya cae dentro de ese rango; si no, pasa a `t`.
  - `hi = t + rtt` si es más ajustado que el anterior o si el anterior era menor que `t`.
  - El reloj del sistema queda **verificado** si está en `[lo − wallToleranceMs, hi + wallToleranceMs]`; si no, queda **manipulado**.
- **Solo cota inferior** (sin nonce, o con un nonce que no se pidió): `lo` sube si `t` es mayor; nunca baja. Si `t > hi`, se descarta `hi`.

### 6.4 Paso del tiempo (`observe`)

- **Mismo arranque** (`bootId` igual y `monoMs` no retrocede): si `(wall − mono)` cambió más de `wallJumpToleranceMs + deriva(Δ)` respecto de la referencia, el reloj del sistema queda **manipulado** y la referencia se actualiza.
- **Nuevo arranque** (o `monoMs` que retrocede):
  - `lo` continúa desde la última cota vista: `{t: lastSeen.lo, mono: 0, origen: arrastrada}`.
  - `hi` se pierde y la sincronización pendiente se descarta.
  - Si `wall − mono` (la hora al arrancar) es menor que `lastSeen.wall − wallToleranceMs`, el reloj del sistema queda **manipulado**.
- Siempre se guarda `lastSeen = {bootId, mono, wall, lo}`.

### 6.5 Lectura

```
confiable = autoTime == true ∧ reloj del sistema verificado ∧ (no reinició sin re-sincronizar ∨ trustWallAfterReboot)
            ∧ wall ≥ lo − tolerancia ∧ (hi desconocida ∨ wall ≤ hi + tolerancia)
ahora     = confiable ? min(max(wall, lo), hi ?? ∞) : lo
```

| Calidad | Significado |
|---|---|
| `synced` | Hay `hi`: hora acotada con precisión (incluso sin red, mientras no reinicie) |
| `lower-bound` | Solo cota inferior firmada en este arranque |
| `wall-corroborated` | Tras reiniciar sin red, reloj del sistema verificado y coherente |
| `degraded` | Tras reiniciar sin red, solo `lo` (el bloqueo puede durar de más lo que estuvo apagado) |
| `none` | Nunca hubo hora firmada: no se acepta ningún bloqueo |

## 7. Autorización de los tutores

Para cada tutor **activo** del padrón vale su **última declaración** (mayor `seq`):

- Una autorización solo vale si la firmó la clave que hoy figura para ese tutor en el padrón.
- Una revocación vale aunque la escuela haya rotado su clave después. La escuela no puede borrar una oposición rotando claves; solo puede quitar o suspender al tutor en el padrón (p. ej. por orden judicial), y eso DEBE notificarse.
- Si **algún** tutor activo revocó → `REVOKED_BY_GUARDIAN`. Es la oposición expresa del art. 641 del CCyC: prevalece sobre la presunción de conformidad.
- Política `any`: basta un tutor; las ventanas efectivas son la **unión** de las autorizaciones vigentes.
- Política `all`: todos los tutores activos deben autorizar; las ventanas efectivas son la **intersección**.
- Una autorización con `classroomIds` solo cuenta para esas aulas.
- Los tutores suspendidos no cuentan para nada.

Las revocaciones no llegan a un teléfono sin red: una autorización sigue valiendo hasta el fin de sus ventanas. Por eso la vigencia máxima es corta (`maxGrantValidityMs`, 8 días por defecto) y la app del tutor renueva semanalmente.

## 8. Sesiones de bloqueo

- Cada orden de bloqueo abre una **sesión** con un `sessionId` aleatorio (≥ 128 bits recomendado). Puede haber varias a la vez.
- El desbloqueo termina **exactamente** esa sesión. Un desbloqueo viejo no afecta otra sesión, y un bloqueo ya terminado no vuelve aunque se reenvíe.
- `nbf` permite **planificar**: el docente arma el bloqueo de 8:00 a 9:20 por adelantado. Es la vía confiable en iOS, porque el sistema aplica el horario aunque la app esté cerrada.
- La app docente, al apagar el interruptor "Bloqueo Celulares Del Salón", DEBE enviar el desbloqueo de cada sesión que abrió.

## 9. Decisión (`decide`) y plan

Si no hay hora confiable → `NO_TRUSTED_TIME`, sin bloqueo. Si no, con `ahora` de §6.5, para cada sesión vigente de un aula de la que el alumno es miembro:

1. Si `ahora ≥ exp` → `SESSION_EXPIRED`.
2. Si la autorización (§7) falla → su motivo.
3. Si `nbf` existe y `ahora < nbf` → `SESSION_PENDING`.
4. Si `ahora` no está en ninguna ventana efectiva → `OUTSIDE_AUTHORIZED_WINDOW`.
5. Si no → bloqueada hasta `min(exp, fin de la ventana que contiene a ahora)`.

Resultado:
- `locked` es verdadero si alguna sesión bloquea.
- `lockedUntil` es el máximo de esos fines.
- `reason`:
  - Si hay bloqueo: `LOCKED`.
  - Si no, el primer motivo presente en este orden: `REVOKED_BY_GUARDIAN`, `NO_GUARDIAN_ROSTER`, `NO_AUTHORIZATION`, `OUTSIDE_AUTHORIZED_WINDOW`, `SESSION_PENDING`, `SESSION_EXPIRED`.
  - Si no hay ninguno: `NO_SESSION`.
- `nextChangeAt`: el próximo instante, posterior a `ahora`, en que la decisión cambia sin mensajes nuevos. Es el fin de un bloqueo, o el inicio de un bloqueo pendiente o fuera de ventana.

`plan(horizonte)` devuelve los tramos `[inicio, fin)` en que cada sesión bloquearía dentro de `[ahora, ahora + horizonte)`. Es la intersección de `[max(ahora, nbf), exp)` con las ventanas efectivas. Sirve para armar los horarios `DeviceActivity` en iOS y las alarmas en Android.

**Garantía de kill-switch:** todo bloqueo termina como máximo en `min(exp, fin de la ventana del tutor)` medido en la escala confiable. Ese plazo está acotado por `maxSessionMs` (6 h) y `maxWindowMs` (10 h). Como `lo` solo avanza con el tiempo de encendido, ningún teléfono puede quedar bloqueado por más tiempo encendido que la duración de su sesión, pase lo que pase con la red o el reloj.

## 10. Política por defecto

| Parámetro | Valor | Para qué |
|---|---|---|
| `clockDriftPpm` | 200 | Deriva admitida del monotónico (~3 s cada 4 h) |
| `wallToleranceMs` | 10 s | Margen para comparar el reloj del sistema con `[lo, hi]` |
| `wallJumpToleranceMs` | 5 s | Salto del reloj del sistema que no se considera manipulación |
| `trustWallAfterReboot` | `true` | Tras reiniciar sin red, usar el reloj del sistema si fue verificado |
| `maxSyncRttMs` | 30 s | Ida y vuelta máxima para una sincronización precisa |
| `maxClockSkewMs` | 5 min | Adelanto máximo del `iat` de una orden |
| `maxWindowMs` | 10 h | Largo máximo de una ventana del tutor |
| `maxWindowsPerGrant` | 64 | Ventanas por autorización |
| `maxGrantValidityMs` | 8 días | Vigencia máxima de una autorización |
| `maxSessionMs` | 6 h | Duración máxima de una sesión de bloqueo |
| `maxPlanAheadMs` | 7 días | Anticipación máxima de un bloqueo planificado |
| `maxActiveSessions` | 64 | Sesiones simultáneas |
| `maxEndedSessions` | 512 | Sesiones terminadas recordadas |
| `maxTokenLength` | 65 536 | Largo máximo de un mensaje |

La política se fija en el enrolamiento y no puede cambiarse por la red.

## 11. Contrato con la plataforma

**Ambas plataformas**

- Persistir el estado después de cada llamada, en almacenamiento disponible **antes del primer desbloqueo** del teléfono:
  - Android: *device-protected storage* con `directBootAware`.
  - iOS: un archivo del App Group con una clase de protección que permita leerlo tras el arranque.
- Llamar a `observe` al arrancar, al encender la pantalla, al desbloquear, ante cambios de hora o zona horaria, y cada ≤ 60 s mientras haya un bloqueo.
- Con red: `beginTimeSync` y una atestación al conectar y cada ≤ 5 min. El backend DEBE devolver el nonce dentro de la atestación firmada.
- Tras cada decisión, informar al backend un acuse `{locked, reason, lockedUntil, calidad}`, sin datos personales. Así el docente ve qué teléfonos no bloquearon.
- **Nunca** bloquear llamadas de emergencia (911, 107, 100, 102) ni la llamada a los tutores. La pantalla de bloqueo DEBE mostrar por qué está bloqueado, hasta qué hora y cómo pedir ayuda.

**Android**

- Re-evaluar con `ACTION_SCREEN_ON`, `ACTION_USER_PRESENT`, `ACTION_TIME_CHANGED` y `ACTION_TIMEZONE_CHANGED`.
- No hace falta una alarma exacta: con la pantalla apagada el bloqueo no se ve.
- La pantalla de bloqueo es una superposición `TYPE_ACCESSIBILITY_OVERLAY`.

**iOS**

- Usar `plan()` para armar horarios `DeviceActivity`, de al menos 15 min y con la regla de detener el monitoreo antes de reiniciarlo.
- La extensión `DeviceActivityMonitor` (límite de unos 6 MB) NO DEBE verificar firmas. Solo aplica o quita el escudo según el plan precalculado por la app.

## 12. Garantías por escenario QA y riesgos residuales

| QA | Qué garantiza el núcleo | Vectores |
|---|---|---|
| QA-02 modo avión | El bloqueo sigue igual sin red | `qa02-modo-avion` |
| QA-03 13:00 sin red | Exacto si el reloj del sistema está verificado; si no, ≤ deriva (~3 s en 4,5 h) | `qa03-*` |
| QA-04 cambio de hora | El cambio se detecta y se ignora; zona horaria sin efecto (todo en UTC) | `qa04-*`, `reloj-incorrecto-antes-de-sincronizar` |
| QA-05 reinicio sin red | El bloqueo vuelve al primer `observe`; termina a las 13:00 o, si el reloj fue manipulado, como máximo el tiempo apagado más tarde | `qa05-*` |
| QA-01, 06, 07, 08 | Dependen de la capa nativa; el núcleo da `decide` / `plan` y los acuses | — |

**Riesgos residuales conocidos**

1. **Pasos chicos más reinicios.** Adelantar el reloj menos de `wallJumpToleranceMs` (5 s) y reiniciar sin red, muchas veces, gana como máximo 5 s por reinicio, siempre que se use el reloj tras reiniciar. Con `trustWallAfterReboot=false` desaparece, a cambio de bloqueos más largos tras un apagado. Prueba: `clock.test.ts`.
2. **Revocación sin red.** Una revocación no llega a un teléfono sin red; la autorización vale hasta el fin de sus ventanas (≤ 8 días).
3. **Restauración de datos.** Si el alumno restaura los datos de la app a una copia vieja, olvida sesiones terminadas. Solo puede volver a bloquearse a sí mismo dentro de la ventana autorizada; no le sirve para desbloquear.
4. **Maleabilidad de ECDSA.** `(r, n−s)` también verifica. Nunca se usa la firma como identificador: los IDs vienen en la carga.

## 13. Vectores de conformidad

[`core/vectors/conformance.json`](../core/vectors/conformance.json) contiene 31 escenarios (426 pasos) con claves públicas, tokens firmados, lecturas `Env` y resultados esperados escritos a mano.

Una implementación conforme:

1. Por cada vector, crea el estado con `createDeviceState(enrollment, policy)`.
2. Ejecuta cada paso (`observe`, `beginTimeSync`, `ingest`, `decide`, `plan`) con el `env` dado.
3. Obtiene exactamente lo indicado en `expect`:
   - `ingest`: compara `{ok, effect|error}`;
   - `decide`: compara solo las claves presentes; `quality`, `wallTrusted` y `wallTampered` son de `decision.clock`;
   - `plan`: compara la lista completa.

Las versiones Swift y Kotlin DEBEN pasar el 100 % de los vectores en su CI.
