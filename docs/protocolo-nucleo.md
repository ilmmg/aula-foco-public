# Protocolo del núcleo de decisión — Aula Foco v1

**Documentación:** [Español](protocolo-nucleo.md) · [English](en/protocol-core.md)

Estado: borrador normativo (revisión 2, tras revisión adversarial) · Implementación de referencia: [`core/`](../core) (TypeScript) · Vectores: [`core/vectors/conformance.json`](../core/vectors/conformance.json)

Este documento define **cuándo el teléfono del alumno debe estar bloqueado**. Las implementaciones nativas (Swift en iOS, Kotlin en Android) y el backend deben comportarse exactamente igual que la implementación de referencia; los vectores de conformidad son la prueba de eso.

Las palabras DEBE, NO DEBE y PUEDE tienen el sentido de RFC 2119.

---

## 1. Idea en una línea

Un teléfono se bloquea solo si se cumplen **las dos llaves** a la vez, verificadas en el propio teléfono y sin depender de la red:

1. **Llave 1 — Tutor:** una autorización firmada por un tutor del alumno que incluye la hora actual dentro de sus ventanas (p. ej. lun–vie 8:00–13:00), sin oposición de ningún tutor activo.
2. **Llave 2 — Docente:** una orden de bloqueo firmada por un docente de un aula del alumno, vigente ahora.

Y la hora "actual" sale de un **reloj confiable** que el alumno no puede adelantar.

## 2. Modelo de amenazas

| Adversario | Qué intenta | Cómo se mitiga en el núcleo |
|---|---|---|
| Alumno (dueño del teléfono) | Desbloquear antes: cambiar hora o zona horaria, reiniciar sin red, demorar respuestas, reenviar un desbloqueo viejo | Reloj confiable (§6), sesiones con registro de finalizadas (§8) |
| Compañero o tercero en la red | Bloquear teléfonos ajenos, falsificar o reenviar órdenes, atrasar el reloj de otro | Firmas ES256 con claves fijadas en el enrolamiento (§4), nonces aleatorios de un solo uso (§6.4), registro de finalizadas (§8) |
| Docente de otra aula | Bloquear o cancelar sesiones de alumnos que no son suyos | Padrón del aula firmado por la escuela; las órdenes exigen que el alumno sea miembro del aula (§5.4) |
| Docente fuera de horario | Bloquear a las 14:00 o un sábado | Ventanas firmadas por el tutor (§7) |
| Escuela o servidor | Bloquear sin consentimiento o borrar una oposición | Solo un tutor firma autorizaciones; una revocación solo la levanta la clave que la firmó (§7) |

**Supuestos de confianza** (explícitos, a documentar ante escuelas y tutores):

- La **escuela** verifica la identidad de cada tutor (p. ej. DNI contra el legajo) antes de incluir su clave en el padrón. Es el punto más sensible: puede registrar una clave falsa como tutor, y puede **dar de baja o suspender** a un tutor (lo que anula su oposición).
  - El backend DEBE notificar a todos los tutores cada cambio del padrón y guardar un registro auditable.
  - Lo que el teléfono garantiza: un cambio de etiqueta (gid) o una rotación de clave **no** borran una oposición; solo una baja explícita lo hace.
- La **autoridad de tiempo** (backend) firma la hora correcta.
- La plataforma genera nonces con un generador criptográfico y serializa las llamadas al núcleo (§11).
- El núcleo **no protege** contra:
  - un teléfono con la app modificada, rooteado o con jailbreak;
  - el modo seguro de Android o `adb`.

  Eso lo cubren la capa nativa y la detección por heartbeat del servidor: la manipulación es visible, no imposible.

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

Controles, en este orden (el primero que falla define el error):

1. El token es texto. Si no → `MALFORMED`.
2. Solo contiene `A–Z a–z 0–9 - _ .`. Si no → `MALFORMED`. Se controla antes que el largo, así el largo se mide en caracteres ASCII (= bytes) en todas las plataformas.
3. Largo ≤ `maxTokenLength`. Si no → `TOO_LARGE`.
4. Exactamente tres partes, cada una en base64url **canónico**: sin `=`, largo mod 4 ≠ 1, y los bits sobrantes del último carácter en cero. Si no → `MALFORMED`.
5. Cabecera en JSON canónico (§4.2). Si no → `NON_CANONICAL`. Si no es un objeto → `MALFORMED`.
6. `alg` debe ser exactamente `"ES256"`; cualquier otra cosa, incluidos `none`, `HS256` o un objeto, da `UNSUPPORTED_ALG`.
7. La cabecera tiene **exactamente** las claves `alg`, `kid`, `typ`. Si hay otra (`jwk`, `jku`, `x5u`, `crit`, …) → `MALFORMED`. Las claves de verificación salen **solo** del estado local.
8. `typ` es uno de la tabla 4.3. Si no → `UNKNOWN_TYPE`.
9. `kid` tiene 43 caracteres base64url: es la huella RFC 7638 (SHA-256) de la clave pública del firmante. Si no → `MALFORMED`.
10. Carga en JSON canónico. Si no → `NON_CANONICAL`. Si no es un objeto → `MALFORMED`.
11. Firma de 64 bytes `r‖s` (IEEE P1363). Si no → `MALFORMED`. Android Keystore produce DER: hay que convertir.

Ningún contenido de token puede hacer fallar la función: un error interno inesperado se informa como `MALFORMED`.

### 4.2 JSON canónico

Subconjunto estricto de JCS (RFC 8785), elegido para que Swift, Kotlin y TypeScript no puedan interpretar distinto los mismos bytes. Los bytes firmados DEBEN estar ya en forma canónica: el verificador decodifica, re-serializa y compara byte a byte. Si difieren → `NON_CANONICAL`.

- UTF-8 válido, sin BOM.
- **Profundidad de anidamiento ≤ 8.** Se cuentan los `[` y `{` fuera de cadenas y se verifica **antes** de parsear, para no agotar la pila.
- Objetos con claves ordenadas por unidades UTF-16, sin espacios ni claves repetidas.
- Números: **solo enteros** en [−2⁵³+1, 2⁵³−1], sin decimales ni exponente. `-0` se escribe `0`, así que el texto `-0` no es canónico.
- **Cadenas** (claves y valores): solo ASCII imprimible U+0020–U+007E, **sin `"` ni `\`**. Por eso nunca hay secuencias de escape, y quedan excluidos los caracteres de control, los no ASCII y los sustitutos sueltos (*surrogates*).
- Instantes: milisegundos epoch UTC, enteros en [0, 2⁴⁷]. **Nunca** se usan zonas horarias en el teléfono del alumno.
- `version` y `seq`: enteros en [1, 2⁴⁸].
- IDs: `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Nonce: `^[A-Za-z0-9_-]{16,128}$`.
  - Las expresiones se aplican a la **cadena completa** (Kotlin `matches()`, Swift `wholeMatch`), sin tolerar un salto de línea final.
  - Los IDs son seudónimos opacos: no deben contener nombres ni DNI.

### 4.3 Tipos de mensaje (versión `v: 1`)

| `typ` | Firma | Campos obligatorios | Opcionales |
|---|---|---|---|
| `af-guardians+jws` | Escuela | `v, schoolId, studentId, version, iat, grantPolicy ("any"\|"all"), guardians[1..8]{gid, jwk, status ("active"\|"suspended")}` | — |
| `af-classroom+jws` | Escuela | `v, schoolId, classroomId, version, iat, teachers[0..64]{tid, jwk}, students[0..1000]` | — |
| `af-grant+jws` | Tutor | `v, gid, schoolId, studentId, seq, iat, validFrom, validUntil, windows[[inicio, fin], …]` | `classroomIds[1..64]` |
| `af-revoke+jws` | Tutor | `v, gid, schoolId, studentId, seq, iat` | — |
| `af-cmd+jws` (bloqueo) | Docente | `v, cmdId, schoolId, classroomId, tid, action:"lock", sessionId, iat, exp` | `nbf` |
| `af-cmd+jws` (desbloqueo) | Docente | `v, cmdId, schoolId, classroomId, tid, action:"unlock", sessionId, iat` | — |
| `af-time+jws` | Autoridad de tiempo | `v, t` | `nonce` |

Reglas estructurales (si falla alguna → `SCHEMA`):

- **Campos:** no hay claves desconocidas ni campos faltantes, los tipos son los correctos y `v` vale 1.
- **Claves públicas:** `jwk` es exactamente `{crv:"P-256", kty:"EC", x, y}`, con `x` e `y` de 32 bytes y el punto sobre la curva.
- **Sin repetidos:** en ninguna lista se repiten valores: `gid`, `tid`, claves de un padrón, `students`, `classroomIds`.
- **Ventanas:**
  - hay al menos una;
  - cada una cumple `inicio < fin`;
  - están ordenadas y **separadas estrictamente** (`inicio > fin anterior`): dos ventanas contiguas se unirían y burlarían `maxWindowMs`;
  - todas caen dentro de `[validFrom, validUntil]`, y `validFrom < validUntil`.
- **Bloqueo:** `exp > (nbf ?? iat)` y `nbf ≥ iat`.

Las ventanas son **instantes absolutos**: la app del tutor convierte "lun–vie 8 a 13 h" a intervalos UTC para la semana. Así el teléfono del alumno no hace cálculos de zona horaria ni de horario de verano, y cambiar la zona horaria no tiene ningún efecto.

## 5. Reglas de aceptación (`ingest`)

`ingest(estado, env, token)` primero ejecuta `observe` (§6.3), que incluye el mantenimiento de §5.6. Después valida en el orden indicado: ante el primer fallo devuelve `{ok:false, error}` y el estado observado sin otros cambios. Si acepta, vuelve a hacer el mantenimiento.

### 5.1 Padrón de tutores

1. Si `kid` no es la huella de la clave de la escuela → `UNKNOWN_SIGNER`. Firma inválida → `BAD_SIGNATURE`. Estructura → `SCHEMA`.
2. `schoolId` o `studentId` distintos de los del enrolamiento → `WRONG_SCOPE`.
3. Versión:
   - menor que la guardada → `ROLLBACK`;
   - igual → `no-op` (se conserva el primero recibido);
   - mayor → se guarda (`roster-updated`).
4. Al guardar, se **olvidan** las declaraciones (§7) cuyo `gid` no figura en el padrón nuevo **y** cuya clave tampoco figura. Es la baja explícita de un tutor.

### 5.2 Padrón de aula

1. Firma de la escuela, estructura y versión como en 5.1 (`classroom-updated`). `schoolId` ajeno → `WRONG_SCOPE`.
2. El alumno es miembro si su `studentId` figura en `students`.
3. Un aula **desconocida de la que el alumno no es miembro no se guarda**: el resultado es `no-op`. Un aula conocida de la que el alumno dejó de ser miembro se guarda **sin docentes**, conservando solo la versión para impedir volver a un padrón viejo.
4. Al guardar, terminan las sesiones de esa aula en dos casos: si el alumno dejó de ser miembro, o si el docente que la abrió (`tid`) ya no figura.

### 5.3 Autorización y revocación del tutor

1. Sin padrón de tutores → `NO_GUARDIAN_ROSTER`.
2. `kid` debe ser la huella de un tutor del padrón, en cualquier estado; si no → `UNKNOWN_SIGNER`. Firma → `BAD_SIGNATURE`. Estructura → `SCHEMA`.
3. `gid` distinto del tutor dueño de esa clave → `UNKNOWN_SIGNER`. Escuela o alumno ajenos → `WRONG_SCOPE`.
4. Solo para autorizaciones, cualquiera de estos casos da `POLICY_LIMIT`:
   - `validUntil − validFrom > maxGrantValidityMs`;
   - más de `maxWindowsPerGrant` ventanas;
   - alguna ventana más larga que `maxWindowMs`.
5. Sea `E` la declaración guardada para ese `gid`:
   - si `E` es una revocación firmada con **otra** clave → `REVOCATION_HELD`. Solo la clave que revocó puede levantar o reemplazar su revocación;
   - si `seq < E.seq` → `STALE`;
   - si `seq = E.seq`: una revocación reemplaza a una autorización; cualquier otro empate es `no-op`.
6. Si `seq > (E.seq ?? 0) + 2²⁰` → `POLICY_LIMIT`. Así nadie puede agotar el contador con un valor enorme.
7. Se guarda (`statement-recorded`).

La app del tutor DEBE mantener `seq` creciente aunque cambie de teléfono (el backend guarda el último valor).

### 5.4 Orden del docente

Las sesiones se identifican por el par **(classroomId, sessionId)**: el mismo `sessionId` en otra aula es otra sesión.

1. Sin ningún padrón de aula → `NO_CLASSROOM_ROSTER`. `kid` que no es de ningún docente de las aulas guardadas → `UNKNOWN_SIGNER`. Firma → `BAD_SIGNATURE`. Estructura → `SCHEMA`.
2. `classroomId` sin padrón → `NO_CLASSROOM_ROSTER`. El firmante no figura en esa aula con ese `tid` → `UNKNOWN_SIGNER`. `schoolId` ajeno → `WRONG_SCOPE`. El alumno no es miembro → `NOT_ENROLLED_IN_CLASSROOM` (defensa adicional: las aulas ajenas no guardan docentes).
3. **Desbloqueo:**
   - si la sesión está vigente, termina (`session-ended`);
   - si ya tiene registro de finalizada → `no-op`;
   - si no se conoce, se registra como **cancelada por anticipado** (`no-op`), para que su bloqueo, si llega después, no se aplique.
4. **Bloqueo**, en orden:
   - la sesión tiene registro de finalizada → `SESSION_ENDED`;
   - no hay hora confiable → `NO_TRUSTED_TIME`;
   - `exp − (nbf ?? iat) > maxSessionMs` → `POLICY_LIMIT`;
   - `nbf − iat > maxPlanAheadMs` → `POLICY_LIMIT`;
   - con `cota = hi` si se conoce, si no `ahora` cuando el reloj del sistema es confiable, si no ninguna: si hay cota y `iat > cota + maxClockSkewMs` → `POLICY_LIMIT`. Con solo la cota inferior no se puede afirmar que `iat` esté en el futuro, así que se acepta;
   - `exp ≤ ahora` → `EXPIRED`;
   - la sesión ya existe:
     - si la abrió otro docente (`tid` distinto) → `WRONG_SCOPE`;
     - si `iat` no es mayor que el guardado → `no-op`;
     - si es mayor → `session-updated` (extender o re-planificar);
   - ya hay `maxActiveSessions` sesiones guardadas (vigentes **o** planificadas) → `POLICY_LIMIT`;
   - si no → `session-started`.
5. La orden se acepta aunque en ese momento no haya autorización del tutor: la autorización se evalúa al decidir (§9). Así no importa en qué orden lleguen los mensajes.

### 5.5 Atestación de hora

`kid` de la autoridad de tiempo; si no → `UNKNOWN_SIGNER`. Firma → `BAD_SIGNATURE`. Estructura → `SCHEMA`. Se aplica según §6.4 (`time-anchored`, aun cuando se ignore por contradictoria).

### 5.6 Registro de sesiones finalizadas y mantenimiento

Cada entrada del registro guarda `{classroomId, sessionId, tipo, keepUntil}`, con `tipo` igual a `ended` o `precancel`.

**Horizonte.** `H = maxClockSkewMs + maxPlanAheadMs + maxSessionMs`. Cualquier orden de bloqueo emitida antes de ahora vence, como mucho, en `ahora + H`.

**Cuánto se recuerda cada entrada:**

| Tipo | Cuándo se crea | `keepUntil` |
|---|---|---|
| `ended` | Una sesión termina (desbloqueo, vencimiento o cambio de padrón) | `max(exp, ahora + H)` |
| `precancel` | Llega un desbloqueo de una sesión desconocida | `ahora + H` |

Sin hora confiable, `keepUntil` queda en `null` hasta la primera lectura confiable.

**Mantenimiento.** Lo hacen `observe` y cada `ingest` aceptado. Si hay hora confiable:

1. Las sesiones con `ahora ≥ exp` terminan.
2. Los `keepUntil` nulos pasan a `ahora + H`.
3. Se olvidan las entradas con `ahora ≥ keepUntil`.

**Orden y recorte.**

- Cuando varias sesiones terminan a la vez, se registran en orden de `classroomId/sessionId` por unidades UTF-16.
- Si el registro supera `maxEndedSessions`, se descartan primero las `precancel` (de la más vieja a la más nueva). Después, las `ended` con `keepUntil` más temprano (`null` cuenta como el más tardío); en empate, la más vieja.

Así, inundar el registro con desbloqueos de sesiones desconocidas no borra la memoria de una sesión terminada.

## 6. Reloj confiable

### 6.1 Entradas de la plataforma (`Env`)

| Campo | Android | iOS | Dominio |
|---|---|---|---|
| `monoMs` | `SystemClock.elapsedRealtime()` | `mach_continuous_time()` en ms | entero en [0, 2⁴⁰] |
| `bootId` | `Settings.Global.BOOT_COUNT` | `sysctl kern.bootsessionuuid` | 1–128 caracteres U+0021–U+007E sin `"` ni `\` |
| `wallMs` | `System.currentTimeMillis()` | `Date().timeIntervalSince1970 × 1000` | cualquier entero seguro; se acota a [0, 2⁴⁷] |
| `autoTime` | `Settings.Global.AUTO_TIME == 1` | `true` si se aplicó `requireAutomaticDateAndTime` | `true`, `false` o `null` si se desconoce |

En iOS **no** se usa `kern.boottime`: cambia cuando se ajusta el reloj, aunque el teléfono no se haya reiniciado. Un `Env` inválido es un error de la plataforma y produce una excepción.

### 6.2 Cotas y fórmulas

El reloj guarda una **cota inferior** `lo` y, si la hay, una **cota superior** `hi` de la hora real, como anclas `(t, mono)`:

```
deriva(Δ) = ⌊Δ/10⁶⌋·ppm + ⌊((Δ mod 10⁶)·ppm + 999 999) / 10⁶⌋     (= ⌈Δ·ppm/10⁶⌉ exacto, sin desbordar)
lo(ahora) = lo.t + Δ − deriva(Δ)        hi(ahora) = hi.t + Δ + deriva(Δ)        Δ = max(0, monoMs − ancla.mono)
```

**Invariante:** la hora real siempre está en `[lo, hi]`. Nada que controle el alumno puede subir `lo`: solo la mueve una atestación firmada, y nunca hacia atrás.

### 6.3 Paso del tiempo (`observe`)

Cada lectura se clasifica respecto de la última vista (`lastSeen`):

| Tipo | Condición | Qué hace |
|---|---|---|
| `first` | No hay lectura previa | Inicia la referencia del reloj del sistema |
| `same` | Mismo `bootId` y `monoMs ≥ lastSeen.mono` | Detección de saltos (abajo) |
| `stale` | Mismo `bootId`, `monoMs` menor pero a ≤ `staleEnvToleranceMs` | **Lectura vieja aplicada tarde: se ignora** (el estado no cambia) |
| `reboot` | `monoMs` volvió a empezar: mismo `bootId` con retroceso mayor, o `bootId` nuevo con `monoMs < lastSeen.mono` | `lo` continúa desde `{t: lastSeen.lo, mono: max(0, monoMs − maxBootCreditMs)}` (como mucho 10 min de uptime acreditados); `hi` se pierde; si `wall − mono < lastSeen.wall − wallToleranceMs`, el reloj del sistema queda manipulado |
| `ambiguous` | `bootId` nuevo pero `monoMs ≥ lastSeen.mono` (no se sabe si reinició) | `lo` continúa desde `{t: lastSeen.lo, mono: lastSeen.mono}`, que vale en ambas lecturas; `hi` se pierde; salto del reloj del sistema medido contra `lastSeen` |

**Saltos dentro de un arranque.** Con `Δ = monoMs − wallRef.mono`, si `|(wall − mono) − (wallRef.wall − wallRef.mono)| > wallJumpToleranceMs + min(deriva(Δ), wallJumpToleranceMs)`:

- el reloj del sistema queda **manipulado**;
- se borra el arranque verificado;
- se reinicia la referencia.

La tolerancia no pasa de 2 × `wallJumpToleranceMs`, por más tiempo que pase.

En `reboot` y `ambiguous` se descarta la sincronización pendiente. Siempre se guarda `lastSeen = {bootId, mono, wall, lo}`.

### 6.4 Sincronización

`beginTimeSync(nonce)` anota `(nonce, bootId, mono₀)`.

**Requisitos del nonce.** El nonce DEBE tener ≥ 128 bits de un generador criptográfico y usarse **una sola vez**: el núcleo lo consume con la primera respuesta.

**Sincronización precisa.** Ocurre cuando llega una atestación con ese nonce en el mismo arranque y `rtt = mono − mono₀ ∈ [0, maxSyncRttMs]`. Entonces la hora real está en `[t, t + rtt]`:

- **Contradicción:** si `t + rtt < lo` actual, la atestación contradice lo que ya se sabe con certeza (p. ej. una respuesta pre-firmada inyectada). **Se ignora**: el reloj nunca se atrasa.
- **Cota inferior:** se conserva `lo` si ya está en `[t, t + rtt]`; si no, pasa a `t`.
- **Cota superior:** `hi = t + rtt`, si es más ajustada que la anterior o si la anterior era menor que `t`.
- **Reloj del sistema:** queda **verificado en este arranque** si está en `[lo − wallToleranceMs, t + ⌊rtt/2⌋ + wallToleranceMs]`. Si no, queda **manipulado**. Usar la mitad de la ida y vuelta evita que estirar la sincronización dé ventaja.

**Solo cota inferior.** Aplica a una atestación sin nonce, con un nonce que no se pidió o con `rtt` demasiado largo:

- `lo` sube si `t` es mayor; nunca baja;
- si `t > hi`, se descarta `hi`;
- el reloj del sistema **no** se verifica.

### 6.5 Lectura

```
confiable = autoTime == true ∧ reloj verificado ∧ (verificado en ESTE arranque ∨ trustWallAfterReboot)
            ∧ wall ≥ lo − tolerancia ∧ (hi desconocida ∨ wall ≤ hi + tolerancia)
ahora     = confiable ? min(max(wall, lo), hi ?? 2⁴⁷) : lo
```

| Calidad | Significado |
|---|---|
| `synced` | Hay `hi`: hora acotada con precisión (incluso sin red, mientras no reinicie) |
| `lower-bound` | Cota inferior firmada en este arranque, sin superior |
| `wall-corroborated` | Tras reiniciar, reloj del sistema verificado en un arranque anterior (solo con `trustWallAfterReboot`) |
| `degraded` | Tras reiniciar, solo `lo` arrastrada: el bloqueo puede durar de más lo que estuvo apagado |
| `none` | Nunca hubo hora firmada: no se acepta ningún bloqueo |

## 7. Autorización de los tutores

Para cada tutor **activo** del padrón se toma su **última declaración**:

- Se consideran las guardadas bajo su `gid` y también las firmadas con **su clave actual** bajo otro `gid`. Si la escuela le cambia la etiqueta, su oposición no se pierde.
- Gana la de mayor `seq`. En un empate, la revocación gana a la autorización; si son del mismo tipo, gana la de su propio `gid`.
- Una **autorización** solo vale si la firmó la clave que hoy figura para ese tutor.
- Una **revocación** vale aunque la clave haya rotado. Solo la levanta la misma clave que la firmó (§5.3), o una baja explícita del tutor en el padrón (§5.1), que es visible y DEBE notificarse.

Con eso:

- Si **algún** tutor activo revocó → `REVOKED_BY_GUARDIAN`. La oposición expresa de cualquier tutor activo prevalece sobre el consentimiento de los demás.
- Política `any`: basta un tutor; las ventanas efectivas son la **unión** de las autorizaciones vigentes.
- Política `all`: todos los tutores activos deben autorizar; las ventanas efectivas son la **intersección**.
- Una autorización con `classroomIds` solo cuenta para esas aulas. Los tutores suspendidos no cuentan.

Las revocaciones no llegan a un teléfono sin red: una autorización sigue valiendo hasta el fin de sus ventanas. Por eso la vigencia máxima es corta (`maxGrantValidityMs`, 8 días por defecto) y la app del tutor renueva semanalmente.

## 8. Sesiones de bloqueo

- **Identificación:** cada orden de bloqueo abre una sesión `(classroomId, sessionId)`. El `sessionId` es aleatorio (≥ 128 bits recomendado) y nunca se reutiliza. Puede haber varias sesiones a la vez.
- **Inicio:** una sesión empieza en `nbf` o, si no lo tiene, en `iat`. Un `iat` unos minutos adelantado (reloj del docente) deja la sesión pendiente hasta entonces.
- **Planificación:** `nbf` permite planificar el bloqueo de 8:00 a 9:20 por adelantado. Es la vía confiable en iOS, porque el sistema aplica el horario aunque la app esté cerrada.
- **Extensión:** solo el docente que abrió la sesión puede extenderla o re-planificarla.
- **Fin:** cualquier docente del aula puede desbloquearla. El desbloqueo termina **exactamente** esa sesión.
- **Reenvíos:** el registro de §5.6 garantiza que una sesión terminada no vuelve aunque se reenvíe su orden, incluso una extensión que el teléfono nunca recibió.
- **App docente:** al apagar el interruptor "Bloqueo Celulares Del Salón", la app DEBE enviar el desbloqueo de cada sesión que abrió.

## 9. Decisión (`decide`) y plan

Si no hay hora confiable → `NO_TRUSTED_TIME`, sin bloqueo. Si no, con `ahora` de §6.5, se recorren en orden de clave las sesiones de aulas de las que el alumno es miembro:

1. Si `ahora ≥ exp` → `SESSION_EXPIRED`.
2. Si la autorización (§7) falla → su motivo.
3. Si `ahora < (nbf ?? iat)` → `SESSION_PENDING`.
4. Si `ahora` no está en ninguna ventana efectiva → `OUTSIDE_AUTHORIZED_WINDOW`.
5. Si no → la sesión bloquea hasta `min(exp, fin de la ventana que contiene a ahora)`.

Cada sesión con autorización aporta sus **tramos**: `[max(ahora, nbf ?? iat), exp)` intersecado con las ventanas efectivas. La unión de los tramos de todas las sesiones forma el **tramo bloqueado continuo**.

Resultado:

- `locked`: alguna sesión bloquea ahora.
- `locks`: las sesiones que bloquean ahora, cada una con su fin.
- `lockedUntil`: el fin del tramo bloqueado continuo que contiene a `ahora`. Si al terminar una sesión empieza otra, el fin es el de la última.
- `nextChangeAt`:
  - si hay bloqueo, igual a `lockedUntil`;
  - si no, el inicio del próximo tramo, o `null` si no hay ninguno.
- `reason`:
  - con bloqueo: `LOCKED`;
  - sin bloqueo, el primer motivo presente en este orden: `REVOKED_BY_GUARDIAN`, `NO_GUARDIAN_ROSTER`, `NO_AUTHORIZATION`, `OUTSIDE_AUTHORIZED_WINDOW`, `SESSION_PENDING`, `SESSION_EXPIRED`;
  - si no hay ninguno: `NO_SESSION`.

`plan(horizonte)` devuelve los tramos `[inicio, fin)` de cada sesión dentro de `[ahora, ahora + horizonte)`. Van ordenados por inicio, aula y sesión. Sirven para armar los horarios `DeviceActivity` en iOS y las alarmas en Android.

**Garantía de kill-switch:**

- Una sesión bloquea solo dentro de `[nbf ?? iat, exp)` y de la ventana del tutor. Como `exp − (nbf ?? iat) ≤ maxSessionMs` (6 h), ningún bloqueo dura más que eso en la escala confiable.
- Esa escala no supera nunca la hora real y solo avanza con el tiempo que el teléfono está encendido. Por eso, pase lo que pase con la red o el reloj, ningún teléfono queda bloqueado indefinidamente.

## 10. Política por defecto

| Parámetro | Valor | Para qué |
|---|---|---|
| `clockDriftPpm` | 200 | Deriva admitida del monotónico (~3 s cada 4 h) |
| `wallToleranceMs` | 5 s | Margen para comparar el reloj del sistema con las cotas |
| `wallJumpToleranceMs` | 5 s | Salto del reloj del sistema que no se considera manipulación (tope total 10 s) |
| `trustWallAfterReboot` | **`false`** | Tras reiniciar, no usar el reloj del sistema hasta verificarlo de nuevo |
| `staleEnvToleranceMs` | 60 s | Retroceso del monotónico que se toma como lectura vieja, no como reinicio |
| `maxBootCreditMs` | 10 min | Uptime que se acredita como máximo tras un reinicio |
| `maxSyncRttMs` | 10 s | Ida y vuelta máxima para una sincronización precisa |
| `maxClockSkewMs` | 5 min | Adelanto máximo del `iat` de una orden respecto de la cota superior |
| `maxWindowMs` | 10 h | Largo máximo de una ventana del tutor |
| `maxWindowsPerGrant` | 64 | Ventanas por autorización |
| `maxGrantValidityMs` | 8 días | Vigencia máxima de una autorización |
| `maxSessionMs` | 6 h | Duración máxima de una sesión de bloqueo |
| `maxPlanAheadMs` | 7 días | Anticipación máxima de un bloqueo planificado |
| `maxActiveSessions` | 256 | Sesiones guardadas (vigentes y planificadas) |
| `maxEndedSessions` | 2048 | Entradas del registro de finalizadas |
| `maxTokenLength` | 65 536 | Largo máximo de un mensaje |

La política se fija en el enrolamiento y no puede cambiarse por la red.

`trustWallAfterReboot=true` es una opción para escuelas que prefieren el desbloqueo exacto a las 13:00 tras un reinicio sin red. Tiene un costo: un cambio de hora que la app no llegó a ver antes de reiniciar se acepta (riesgo 1 de §12).

## 11. Contrato con la plataforma

**Ambas plataformas**

- **Serializar** todas las llamadas al núcleo en un único escritor (mutex o cola serial). Dentro de la sección crítica:
  - leer el estado persistido más reciente;
  - leer el `Env` **en ese momento**;
  - llamar al núcleo;
  - persistir de forma atómica (archivo temporal + rename).

  Dos llamadas intercaladas pierden el resultado de una de ellas, por ejemplo un desbloqueo o una revocación.
- Persistir en almacenamiento disponible **antes del primer desbloqueo** del teléfono:
  - Android: *device-protected storage* con `directBootAware`.
  - iOS: un archivo del App Group con una clase de protección que permita leerlo tras el arranque.
- Llamar a `observe`:
  - al arrancar;
  - al encender la pantalla y al desbloquear;
  - **en el mismo instante** en que se recibe un cambio de hora o zona horaria;
  - al apagarse (`ACTION_SHUTDOWN` en Android);
  - periódicamente (≤ 60 s) mientras haya alguna sesión guardada, con la pantalla encendida o apagada. En Android sirven alarmas inexactas.

  El tiempo de encendido sin `observe` se pierde si después el teléfono reinicia sin red.
- Con red: `beginTimeSync` y una atestación al conectar y cada ≤ 5 min. El nonce DEBE salir de un generador criptográfico (≥ 128 bits). El backend DEBE devolver el nonce dentro de la atestación firmada.
- Tras cada decisión, informar al backend un acuse `{locked, reason, lockedUntil, calidad}`, sin datos personales. Así el docente ve qué teléfonos no bloquearon.
- **Nunca** bloquear llamadas de emergencia (911, 107, 100, 102) ni la llamada a los tutores. La pantalla de bloqueo DEBE mostrar por qué está bloqueado, hasta qué hora y cómo pedir ayuda.

**Android**

- Re-evaluar con `ACTION_SCREEN_ON`, `ACTION_USER_PRESENT`, `ACTION_TIME_CHANGED` y `ACTION_TIMEZONE_CHANGED`.
- No hace falta una alarma exacta: con la pantalla apagada el bloqueo no se ve.
- La pantalla de bloqueo es una superposición `TYPE_ACCESSIBILITY_OVERLAY`.

**iOS**

- `bootId` = `kern.bootsessionuuid`.
- Aplicar `requireAutomaticDateAndTime`.
- Usar `plan()` para armar horarios `DeviceActivity`, de al menos 15 min, deteniendo el monitoreo antes de reiniciarlo.
- La extensión `DeviceActivityMonitor` (límite de unos 6 MB) NO DEBE verificar firmas. Solo aplica o quita el escudo según el plan precalculado por la app.

## 12. Garantías por escenario QA y riesgos residuales

| QA | Qué garantiza el núcleo (política por defecto) | Vectores |
|---|---|---|
| QA-02 modo avión | El bloqueo sigue igual sin red | `qa02-modo-avion` |
| QA-03 13:00 sin red | Exacto si el reloj del sistema está verificado en este arranque; si no, ≤ deriva (~3 s en 4,5 h) | `qa03-*` |
| QA-04 cambio de hora | El cambio se detecta y se ignora; zona horaria sin efecto (todo en UTC); un cambio no observado antes de reiniciar tampoco sirve | `qa04-*`, `qa05-cambio-de-hora-*`, `reloj-*` |
| QA-05 reinicio sin red | El bloqueo vuelve al primer `observe` y termina a las 13:00 más el tiempo apagado (y el uptime no acreditado más allá de 10 min); con `trustWallAfterReboot`, exacto a las 13:00 | `qa05-*`, `reloj-primera-lectura-tardia-*` |
| QA-01, 06, 07, 08 | Dependen de la capa nativa; el núcleo da `decide` / `plan` y los acuses | — |

**Riesgos residuales conocidos**

1. **Solo con `trustWallAfterReboot=true`:**
   - un cambio de hora que la app no observó antes de reiniciar se toma como tiempo apagado y puede desbloquear antes;
   - pasos chicos repetidos (< 5 s más deriva acotada) con reinicios ganan hasta ~10 s por reinicio.

   Por eso la opción está desactivada por defecto. La prueba de propiedades mide este caso.
2. **Revocación sin red.** Una revocación no llega a un teléfono sin red; la autorización vale hasta el fin de sus ventanas (≤ 8 días).
3. **Restauración de datos.** Si el alumno restaura los datos de la app a una copia vieja, olvida sesiones terminadas. Solo puede volver a bloquearse a sí mismo dentro de la ventana autorizada; no le sirve para desbloquear.
4. **Lecturas viejas fuera de tolerancia.** Una lectura de `Env` aplicada con más de `staleEnvToleranceMs` de atraso se toma como reinicio y acredita hasta `maxBootCreditMs`. La serialización de §11 lo impide.
5. **Maleabilidad de ECDSA.** `(r, n−s)` también verifica. Nunca se usa la firma como identificador: los IDs vienen en la carga.
6. **Poder de la escuela.** La escuela puede dar de baja o suspender a un tutor y así anular su oposición (§2). El teléfono no puede impedirlo; la mitigación es la notificación obligatoria y el registro auditable.

## 13. Vectores de conformidad

[`core/vectors/conformance.json`](../core/vectors/conformance.json) contiene **56 escenarios (789 pasos)**. Cada paso trae claves públicas, tokens firmados, la lectura `Env` y:

- en `ingest`: el resultado `{ok, effect|error}`;
- en `decide`: la **decisión completa**, con `locks` y `clock.now/lo/hi/quality/wallTrusted/wallTampered` como enteros exactos;
- en `plan`: la lista completa de tramos;
- en **todos** los pasos: `digest`, el SHA-256 (base64url) del JSON canónico del **resumen normativo del estado**. Su estructura está en [`core/src/digest.ts`](../core/src/digest.ts): reloj, padrones (con huellas), declaraciones, sesiones y registro de finalizadas, en orden.

Una implementación conforme:

1. Por cada vector, crea el estado con `createDeviceState(enrollment, policy)`.
2. Ejecuta cada paso (`observe`, `beginTimeSync`, `ingest`, `decide`, `plan`) con el `env` dado.
3. Obtiene exactamente lo indicado en `expect` y el mismo `digest`.

Las versiones Swift y Kotlin DEBEN pasar el 100 % de los vectores en su CI.

Para comprobar que los vectores alcanzan, `npm run mutants` aplica **74 errores plausibles de un porte** (reloj, tutores, sesiones, formato) y verifica que los vectores detecten cada uno. Hoy los detectan todos. Si se agrega una regla al protocolo, también se agrega el mutante que la rompe.
