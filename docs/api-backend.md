# API del backend

**Documentación:** [Español](api-backend.md) · [English](en/backend-api.md)

Base URL local: `http://localhost:3000`

Todas las respuestas HTTP son JSON. Los identificadores deben cumplir:
`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Los tokens son JWS compactos y se
transportan como cadenas opacas.

> **Seguridad:** esta API no tiene autenticación en el MVP. Los endpoints de
> administración no deben publicarse en Internet.

## Salud

### `GET /health`

Respuesta:

```json
{
  "ok": true,
  "timestamp": 1730000000000,
  "service": "aulafoco-backend"
}
```

## Escuelas

### `GET /api/schools`

Lista escuelas:

```json
{ "ok": true, "schools": [{ "id": "escuela-demo", "name": "Escuela N° 1 Demo" }] }
```

### `POST /api/schools`

Body:

```json
{ "id": "escuela-1", "name": "Escuela 1" }
```

Devuelve la escuela y sus claves públicas. Si ya existe, conserva la escuela
existente.

### `GET /api/schools/:id`

Devuelve nombre, JWK públicos y `schoolKid`/`timeKid`. Nunca debe exponer las
claves privadas.

## Enrolamiento

### `POST /api/enroll`

Body:

```json
{
  "schoolId": "escuela-demo",
  "studentId": "alumno-001",
  "name": "Alumno de prueba",
  "deviceId": "device-001"
}
```

Respuesta:

```json
{
  "ok": true,
  "enrollment": {
    "deviceId": "device-001",
    "studentId": "alumno-001",
    "schoolId": "escuela-demo",
    "schoolKey": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." },
    "timeKey": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." }
  },
  "qrData": "..."
}
```

`qrData` es la serialización JSON del objeto `enrollment`, lista para
transportarse por QR en un prototipo. En producción debe existir un protocolo
de enrolamiento autenticado y presencial.

## Padrones de tutores

### `POST /api/schools/:schoolId/students/:studentId/guardians`

Body:

```json
{
  "gid": "tutor-001",
  "name": "Tutor de prueba",
  "status": "active",
  "publicJwk": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." }
}
```

Registra o actualiza el tutor, genera un padrón firmado por la escuela y lo
difunde al alumno conectado.

### `GET /api/schools/:schoolId/students/:studentId/roster`

Devuelve:

```json
{ "ok": true, "token": "<af-guardians+jws>" }
```

## Aulas

### `GET /api/schools/:schoolId/classrooms`

Lista `{ classroom_id, name, version }`.

### `POST /api/schools/:schoolId/classrooms`

Body:

```json
{ "classroomId": "aula-101", "name": "5to Grado A" }
```

### `POST /api/schools/:schoolId/classrooms/:classroomId/teachers`

Body:

```json
{
  "tid": "docente-001",
  "name": "Docente de prueba",
  "publicJwk": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." }
}
```

### `POST /api/schools/:schoolId/classrooms/:classroomId/students`

Body:

```json
{ "studentId": "alumno-001" }
```

Ambos endpoints actualizan y difunden el padrón `af-classroom+jws`.

### `GET /api/schools/:schoolId/classrooms/:classroomId/roster`

Devuelve el token firmado más reciente del aula.

### `GET /api/schools/:schoolId/classrooms/:classroomId/status`

Devuelve los últimos acuses conocidos de los alumnos del aula:

```json
{
  "ok": true,
  "acks": [{
    "student_id": "alumno-001",
    "student_name": "Alumno de prueba",
    "device_id": "device-001",
    "locked": 1,
    "reason": "LOCKED",
    "locked_until": 1730003600000,
    "quality": "synced",
    "updated_at": 1730000000000
  }]
}
```

## Hora

### `POST /api/time-sync`

Body:

```json
{ "schoolId": "escuela-demo", "nonce": "nonce-16-caracteres" }
```

`nonce` es opcional, pero debe tener entre 16 y 128 caracteres permitidos por
el protocolo. Respuesta:

```json
{ "ok": true, "token": "<af-time+jws>", "t": 1730000000000 }
```

El `t` se firma con la clave de tiempo de la escuela. El cliente debe verificar
el JWS con la clave fijada y no confiar en el campo sin firma.

## Relay de mensajes firmados

Los siguientes endpoints reciben un objeto `{ "token": "..." }`, validan que
sea un JWS parseable del tipo esperado, lo persisten y lo difunden:

| Endpoint | Tipo esperado | Alcance |
|---|---|---|
| `POST /api/grants` | `af-grant+jws` | Alumno indicado por `schoolId`/`studentId`. |
| `POST /api/revocations` | `af-revoke+jws` | Alumno indicado por `schoolId`/`studentId`. |
| `POST /api/commands` | `af-cmd+jws` | Alumnos del `classroomId`. |

Ejemplo:

```json
{ "token": "eyJ...eyJ...MEU..." }
```

El relay no sustituye la validación final de `core.ingest`. El cliente debe
rechazar firma, alcance, secuencia, sesión o política inválidos.

## Acuses

### `POST /api/acks`

Body:

```json
{
  "deviceId": "device-001",
  "studentId": "alumno-001",
  "locked": true,
  "reason": "LOCKED",
  "lockedUntil": 1730003600000,
  "quality": "synced"
}
```

El backend conserva solo el último acuse por dispositivo.

## WebSocket

Conexión:

```text
ws://localhost:3000/ws?deviceId=device-001
```

El dispositivo debe estar enrolado. Si no, el servidor cierra con:

| Código | Motivo |
|---:|---|
| `4000` | `deviceId` ausente. |
| `4001` | Dispositivo no enrolado. |

### Mensajes servidor → cliente

Sincronización inicial:

```json
{ "type": "sync", "tokens": ["<jws>", "<jws>"] }
```

Token nuevo:

```json
{ "type": "token", "token": "<jws>" }
```

### Mensajes cliente → servidor

Acuse:

```json
{
  "type": "ack",
  "locked": false,
  "reason": "NO_SESSION",
  "lockedUntil": null,
  "quality": "synced"
}
```

Ping de aplicación:

```json
{ "type": "ping" }
```

Respuesta:

```json
{ "type": "pong", "t": 1730000000000 }
```

El WebSocket actual usa `deviceId` para asociar la conexión. Eso identifica,
pero no autentica; debe reemplazarse por credenciales de dispositivo antes de
producción.

## Errores

Los errores siguen la forma:

```json
{ "ok": false, "error": "descripción legible" }
```

Códigos habituales: `400` para entrada inválida, `404` para recurso ausente y
`500` para errores no controlados. La API aún no tiene un catálogo estable de
códigos máquina; debe definirse antes de publicar clientes externos.
