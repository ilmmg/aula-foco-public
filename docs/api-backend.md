# API del backend

**Documentación:** [Español](api-backend.md) · [English](en/backend-api.md)

Base URL local: `http://localhost:3000`

Todas las respuestas HTTP son JSON. Los identificadores deben cumplir:
`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Los tokens son JWS compactos y se
transportan como cadenas opacas.

## Quién se autentica y cómo

| Actor | Credencial | Rutas |
|---|---|---|
| Teléfono del alumno | Par P-256 propio; responde un desafío firmado al abrir el WebSocket | `POST /api/enroll`, `/ws` |
| Tutor | Su par ES256 registrado; sesión por desafío firmado | `POST /api/grants`, `POST /api/revocations` |
| Docente | Su par ES256 registrado; sesión por desafío firmado | `POST /api/commands`, `GET …/status` |
| Escuela (administración) | `AF_ADMIN_TOKEN` (instancia) o sesión ES256 `role: "admin"` limitada por `schoolId` (en `--dev` sin token queda abierto) | Altas de escuelas, alumnos, aulas, tutores, docentes, admins, tickets y auditoría |

> **Seguridad:** fuera de `--dev`, el servidor exige `AF_ADMIN_TOKEN` al
> arrancar y bloquea las rutas de administración sin credencial (`401` / `403`).
> En producción, publicar siempre detrás de HTTPS/WSS (`AF_REQUIRE_TLS=1`).

## Sin datos personales

El servidor no guarda nombres, emails, teléfonos, documentos ni ubicaciones.
Las altas que reciben `name`, `email`, `phone`, `dni`, `address` u otros campos
personales responden `400`. Los alumnos se identifican con un seudónimo
(`s` + 22 caracteres) y los nombres visibles viven solo en el navegador de la
escuela, el docente o el tutor, en un archivo local de alias.

## Salud

### `GET /health`

```json
{
  "ok": true,
  "timestamp": 1730000000000,
  "service": "aulafoco-backend",
  "schemaVersion": 3,
  "connectedDevices": 0,
  "adminAuthEnabled": true,
  "tlsRequired": true
}
```

Devuelve `503` si falla la verificación de SQLite.

## Escuelas

### `GET /api/schools`

```json
{ "ok": true, "schools": [{ "id": "escuela-demo", "name": "Escuela N° 1 Demo" }] }
```

### `POST /api/schools`

Exige `Authorization: Bearer <AF_ADMIN_TOKEN>` fuera de `--dev`. Body:
`{ "id": "escuela-1", "name": "Escuela 1" }`. Devuelve la escuela y sus claves
públicas. Si ya existe, conserva la existente. El nombre de la escuela es un
rótulo institucional, no un dato personal.

### `GET /api/schools/:id`

Devuelve nombre, JWK públicos y `schoolKid`/`timeKid`. Nunca expone las claves
privadas, que además están selladas en la base con `AF_ENCRYPTION_KEY`.

## Administración escolar y auditoría

Exigen `Authorization: Bearer <AF_ADMIN_TOKEN>` o una sesión ES256
`role: "admin"` correspondiente al mismo `:schoolId` (otro `schoolId` responde
`403`).

### `GET /api/schools/:schoolId/admins`

```json
{
  "ok": true,
  "admins": [{ "adminId": "adm-1", "status": "active", "publicJwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" }, "createdAt": 1730000000000 }]
}
```

### `POST /api/schools/:schoolId/admins`

Body: `{ "adminId": "adm-1", "publicJwk": { … }, "status": "active" }`.
Registra o actualiza un administrador escolar (`active` | `suspended`) y
registra `admin.register` en la auditoría.

### `GET /api/schools/:schoolId/audit?limit=50`

Devuelve los últimos eventos de la cadena de auditoría SHA-256 (`limit` entre
`1` y `500`, sin PII ni tokens crudos) y el estado de verificación global:

```json
{
  "ok": true,
  "chain": { "valid": true, "total": 11, "brokenAtSeq": null },
  "entries": [{
    "seq": 11,
    "schoolId": "escuela-demo",
    "actorRole": "teacher",
    "actorId": "docente-1",
    "action": "relay.command",
    "targetId": "cmd-1",
    "payloadHash": "…",
    "prevHash": "…",
    "entryHash": "…",
    "createdAt": 1730000000000
  }]
}
```

## Alumnos y enrolamiento

### `POST /api/schools/:schoolId/students`

Alta de un alumno a partir del ID interno de la escuela (legajo, número de
lista):

```json
{ "internalId": "legajo 1234" }
```

```json
{ "ok": true, "studentId": "sY3M_dmjdvIcfcDkr2cbSlg", "deviceEnrolled": false }
```

`studentId = "s" + base64url(HMAC-SHA256(AF_PEPPER_KEY, schoolId ‖ 0x00 ‖ internalId))`,
recortado a 22 caracteres. El ID interno se usa para calcularlo y se descarta.
Es idempotente: el mismo ID interno da el mismo seudónimo.

### `GET /api/schools/:schoolId/students`

```json
{ "ok": true, "students": [{ "studentId": "s…", "deviceEnrolled": true }] }
```

### `POST /api/schools/:schoolId/students/:studentId/enrollment-tickets`

Emite un ticket de un solo uso que vence en 15 minutos, para el QR presencial.
Invalida los tickets anteriores sin usar del mismo alumno.

```json
{
  "ok": true,
  "ticket": "<32 caracteres base64url>",
  "expiresAt": 1730000900000,
  "qrData": "{\"v\":1,\"schoolId\":\"escuela-demo\",\"studentId\":\"s…\",\"ticket\":\"…\"}"
}
```

### `POST /api/enroll`

El teléfono genera su par P-256 (en producción, no exportable en Android
Keystore o Secure Enclave) y envía la clave pública con una prueba de posesión:

```json
{
  "schoolId": "escuela-demo",
  "studentId": "s…",
  "ticket": "<del QR>",
  "deviceKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },
  "proof": "<firma ES256 r||s en base64url de af-enroll:v1:<schoolId>:<studentId>:<ticket>>"
}
```

```json
{
  "ok": true,
  "enrollment": {
    "deviceId": "<huella RFC 7638 de deviceKey>",
    "studentId": "s…",
    "schoolId": "escuela-demo",
    "schoolKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },
    "timeKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" }
  }
}
```

- El `deviceId` es la huella de la clave: la identidad sale de la clave.
- Un alumno tiene **un** dispositivo. Usar un ticket nuevo reemplaza la clave
  anterior, que queda revocada, y su conexión WebSocket se cierra con `4004`.
- Un segundo teléfono sin ticket nuevo recibe `403`.

| Estado | Motivo |
|---:|---|
| `400` | Campos faltantes, inválidos o no admitidos. |
| `403` | Prueba de posesión inválida, o ticket inválido, vencido o ya usado. |
| `404` | Escuela inexistente. |
| `409` | Esa clave ya está enrolada para otro alumno. |

## Tutores

### `POST /api/schools/:schoolId/students/:studentId/guardians`

```json
{ "gid": "tutor-001", "status": "active", "publicJwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" } }
```

Registra o actualiza el tutor, genera el padrón firmado por la escuela y lo
difunde al teléfono conectado. Sin nombre: el `gid` debe ser opaco.

### `GET /api/schools/:schoolId/students/:studentId/roster`

```json
{ "ok": true, "token": "<af-guardians+jws>" }
```

## Aulas

### `GET /api/schools/:schoolId/classrooms`

Lista `{ classroom_id, name, version }`. El nombre del aula es un rótulo
institucional.

### `POST /api/schools/:schoolId/classrooms`

Body: `{ "classroomId": "aula-101", "name": "5to Grado A" }`.

### `POST /api/schools/:schoolId/classrooms/:classroomId/teachers`

Body: `{ "tid": "docente-001", "publicJwk": { … } }`. Sin nombre.

### `POST /api/schools/:schoolId/classrooms/:classroomId/students`

Body: `{ "studentId": "s…" }`.

### `GET /api/schools/:schoolId/classrooms/:classroomId/roster`

Devuelve el token firmado más reciente del aula.

### `GET /api/schools/:schoolId/classrooms/:classroomId/status`

Requiere la sesión de un **docente de esa aula** (`Authorization: Bearer …`).
Incluye la evaluación de heartbeat del servidor (`noSignalThresholdMs = 120000`).

```json
{
  "ok": true,
  "sessionActive": true,
  "noSignalThresholdMs": 120000,
  "acks": [{
    "studentId": "s…",
    "deviceEnrolled": true,
    "locked": true,
    "reason": "LOCKED",
    "lockedUntil": 1730003600000,
    "quality": "synced",
    "updatedAt": 1730000000000,
    "connected": true,
    "lastSeenAt": 1730000000000,
    "signal": "active",
    "noSignal": false
  }]
}
```

`locked` es `null` si el teléfono todavía no mandó ningún acuse. `signal` es
`"active"`, `"no_signal"` (enrolado sin acuse ni actividad WS por más de 2 min)
o `"unenrolled"`.

## Sesiones de tutores, docentes y administradores

### `POST /api/auth/challenge`

```json
{ "ok": true, "challengeId": "…", "nonce": "…", "expiresAt": 1730000060000 }
```

El desafío vale 60 segundos y se puede usar una sola vez.

### `POST /api/auth/login`

```json
{
  "challengeId": "…",
  "role": "guardian",
  "schoolId": "escuela-demo",
  "scopeId": "<studentId si es tutor, classroomId si es docente, schoolId si es admin>",
  "subjectId": "<gid, tid o adminId>",
  "sig": "<firma ES256 r||s de af-operator-auth:v1:<nonce>:<role>:<schoolId>:<scopeId>:<subjectId>>"
}
```

```json
{ "ok": true, "token": "<43 caracteres>", "expiresAt": 1730043200000 }
```

La firma se verifica con la clave registrada del tutor, docente o administrador
escolar. Si no existe o la firma falla, la respuesta es la misma:
`403 Credenciales inválidas`. La sesión dura 12 horas, queda atada a rol,
escuela, alcance y sujeto, y el servidor guarda solo el hash del token.

## Hora

### `POST /api/time-sync`

```json
{ "schoolId": "escuela-demo", "nonce": "nonce-16-caracteres" }
```

`schoolId` es obligatorio. `nonce` es opcional, pero debe tener entre 16 y 128
caracteres permitidos por el protocolo. Respuesta:

```json
{ "ok": true, "token": "<af-time+jws>", "t": 1730000000000 }
```

El cliente verifica el JWS con la clave de tiempo fijada y no confía en `t` sin
firma.

## Relay de mensajes firmados

Reciben `{ "token": "…" }` y una sesión del rol indicado. Antes de guardar y
difundir, el relay verifica que:

1. el token sea un JWS válido del tipo esperado y su payload cumpla el esquema
   del núcleo;
2. el emisor del token (`gid` o `tid`, escuela y alcance) coincida con la
   sesión;
3. la firma corresponda a la clave registrada de ese tutor o docente.

| Endpoint | Sesión | Tipo | Difusión |
|---|---|---|---|
| `POST /api/grants` | Tutor del alumno | `af-grant+jws` | Teléfono del alumno |
| `POST /api/revocations` | Tutor del alumno | `af-revoke+jws` | Teléfono del alumno |
| `POST /api/commands` | Docente del aula | `af-cmd+jws` | Teléfonos del aula |

El relay no reemplaza la validación final de `core.ingest` en el teléfono:
secuencias, ventanas, sesiones y reloj los decide el dispositivo.

## WebSocket

```text
ws://localhost:3000/ws
```

Sin parámetros en la URL: el `deviceId` en la URL ya no identifica nada.

### Apertura

1. El servidor envía `{ "type": "challenge", "v": 1, "nonce": "…" }`.
2. El teléfono responde, en menos de 10 segundos:

   ```json
   { "type": "auth", "deviceId": "<huella de su clave>", "sig": "<firma ES256 r||s de af-ws-auth:v1:<nonce>>" }
   ```

3. Si la firma corresponde a una clave enrolada, el servidor envía la
   sincronización inicial. Una conexión nueva del mismo alumno cierra la
   anterior con `4005`.

### Esquema cerrado

| Dirección | Mensajes |
|---|---|
| Servidor → teléfono | `challenge`, `sync { tokens }`, `token { token }`, `pong { t }` |
| Teléfono → servidor | `auth { deviceId, sig }`, `ack { locked, reason, lockedUntil, quality }`, `ping` |

Cada mensaje del teléfono es texto JSON de 1 KB como máximo, con exactamente las
claves de su tipo:

```json
{ "type": "ack", "locked": true, "reason": "LOCKED", "lockedUntil": 1730003600000, "quality": "synced" }
```

- `reason`: los motivos de `decide()` (`LOCKED`, `NO_TRUSTED_TIME`,
  `NO_SESSION`, `SESSION_PENDING`, `SESSION_EXPIRED`, `NO_GUARDIAN_ROSTER`,
  `NO_AUTHORIZATION`, `REVOKED_BY_GUARDIAN`, `OUTSIDE_AUTHORIZED_WINDOW`) o
  los de plataforma (`ACCESSIBILITY_OFF`, `PLATFORM_AUTH_REVOKED`,
  `PROTECTION_DISABLED`).
- `quality`: `synced`, `lower-bound`, `wall-corroborated`, `degraded` o `none`.
- `locked` es `true` si y solo si `reason` es `LOCKED`, y solo entonces
  `lockedUntil` es un entero; si no, es `null`.
- El acuse no lleva `studentId` ni `deviceId`: la identidad sale de la clave
  autenticada.

No hay campos libres. El canal no puede transportar capturas, teclas, archivos
ni otro dato del alumno.

### Códigos de cierre

| Código | Motivo |
|---:|---|
| `1009` | Mensaje de más de 4 KB (corte de transporte). |
| `4001` | Firma del desafío inválida o clave no enrolada. |
| `4002` | Mensaje fuera del esquema: binario, más de 1 KB, JSON inválido, clave extra, valor fuera del conjunto, o un mensaje antes de `auth`. |
| `4003` | Desafío sin responder a tiempo. |
| `4004` | La clave del dispositivo fue revocada por un re-enrolamiento. |
| `4005` | Otra conexión del mismo dispositivo la reemplazó. |
| `4008` | Demasiadas conexiones desde la IP o demasiados mensajes. |

## Límites de peticiones

Cubeta de tokens en memoria (un solo proceso). Al superar un límite, la
respuesta es `429` con `Retry-After`.

| Alcance | Ráfaga | Reposición |
|---|---:|---:|
| `/api/*` por IP | 120 | 2 por segundo |
| `/api/auth/*` por IP | 20 | 1 cada 5 s |
| `/api/enroll` por IP | 10 | 1 cada 10 s |
| Relay por tutor o docente | 30 | 1 cada 2 s |
| Conexiones WebSocket por IP | 20 | 1 cada 2 s |
| Mensajes por conexión WebSocket | 20 | 1 por segundo |

La IP es la del par TCP: detrás de un proxy, todos los clientes comparten la
del proxy hasta configurar un encabezado de confianza.

## Errores

```json
{ "ok": false, "error": "descripción legible" }
```

Códigos habituales: `400` entrada inválida (cuerpo no-objeto, `status` de tutor inválido) o datos personales, `401` sin
sesión, `403` sesión, firma o ticket inválidos, `404` recurso o ruta ausente, `409`
conflicto (clave ya usada por otro tutor/docente/alumno, límite de padrón o `cmdId`
reutilizado con contenido distinto), `413` cuerpo mayor a 128 KB, `429` límite de
peticiones. La API aún no tiene un catálogo estable de códigos para máquinas; debe
definirse antes de publicar clientes externos.
