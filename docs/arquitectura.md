# Arquitectura de Aula Foco

**Documentación:** [Español](arquitectura.md) · [English](en/architecture.md)

## Objetivo

Aula Foco separa la **distribución** de mensajes de la **decisión de bloqueo**.
El servidor ayuda a que los dispositivos reciban información actualizada, pero
el teléfono del alumno conserva las claves públicas necesarias y decide sin
depender de una conexión activa.

## Componentes

### Núcleo (`core/`)

Implementación de referencia, pura y portable:

- `jws.ts`, `jwk.ts`, `base64url.ts`, `canonical-json.ts`: perfil criptográfico
  cerrado;
- `schema.ts`: validación estructural;
- `clock.ts`: reloj confiable y detección de manipulación;
- `authorization.ts`: unión/intersección de autorizaciones y revocaciones;
- `engine.ts`: ingestión, sesiones, decisión y planificación;
- `test/`: pruebas unitarias, escenarios y propiedades adversarias;
- `vectors/`: vectores para futuras implementaciones Swift/Kotlin.

Todas las funciones reciben estado y entradas y devuelven un nuevo estado. La
plataforma nativa persiste el estado y proporciona `Env`.

### Backend (`backend/`)

Servicio de integración:

- `src/index.ts`: composición HTTP, rutas y arranque WebSocket;
- `src/db.ts`: esquema SQLite y operaciones de persistencia;
- `src/keys.ts`: generación/carga de claves P-256 y firma de padrones/hora;
- `src/routes/`: endpoints de administración, relay y acuses;
- `src/ws.ts`: conexiones de dispositivos y entrega en tiempo real.

### Clientes futuros

- **Tutor:** crea grants o revocaciones con una clave privada protegida por el
  sistema operativo.
- **Docente:** crea comandos `lock`/`unlock` con una clave del aula.
- **Alumno:** recibe tokens, ejecuta `core`, aplica la política nativa y envía
  acuses.

## Flujo de datos

### Enrolamiento

1. El backend identifica una escuela y sus claves públicas.
2. `POST /api/enroll` registra el alumno y el dispositivo.
3. La respuesta contiene `Enrollment` y `qrData`.
4. El enrolamiento presencial fija en el dispositivo las claves públicas de la
   escuela y de la autoridad de tiempo.

### Padrón de tutores

1. Un operador registra el JWK público de cada tutor.
2. El backend genera un `GuardianRosterPayload`.
3. La escuela lo firma con su clave P-256.
4. Se entrega al alumno por WebSocket o consulta HTTP.
5. `core.ingest` verifica firma, alcance y versión.

### Padrón de aula

1. Se crea el aula.
2. Se agregan docentes y alumnos.
3. Cada cambio genera una versión nueva firmada por la escuela.
4. El backend difunde el token a los alumnos del aula.

### Hora confiable

1. El dispositivo genera un nonce cuando inicia una sincronización.
2. Solicita `POST /api/time-sync`.
3. El backend firma `{ v: 1, t, nonce }`.
4. `core.beginTimeSync` y `core.ingest` ajustan `[lo, hi]`.
5. La decisión usa la lectura del reloj confiable, no la hora de red sin
   verificar.

### Orden de bloqueo

1. El docente firma `af-cmd+jws`.
2. El cliente docente envía el token a `/api/commands`.
3. El backend lo guarda y lo difunde a la clase.
4. El alumno valida firma, aula, sesión y límites localmente.
5. `core.decide` combina la orden con la autorización del tutor.
6. El alumno aplica o quita el bloqueo y envía un acuse.

## Contrato de confianza

| Elemento | Autoridad | Verificación |
|---|---|---|
| Padrón de tutores | Escuela | `schoolKey` fijada en el enrolamiento. |
| Padrón de aula | Escuela | `schoolKey` fijada en el enrolamiento. |
| Grant/revocación | Tutor | JWK del padrón vigente. |
| Comando | Docente | JWK del padrón del aula. |
| Hora | Backend / autoridad de tiempo | `timeKey` fijada en el enrolamiento. |

El backend transporta mensajes, pero el cliente no debe confiar en que el
servidor haya validado el contenido solo porque lo entregó.

## Persistencia y consistencia

SQLite usa claves primarias y restricciones para evitar duplicados básicos.
Los padrones y declaraciones se conservan como el último token firmado
conocido. El estado completo del dispositivo no vive en el backend: el cliente
lo reconstruye ingiriendo los tokens recibidos.

Las conexiones WebSocket reciben un paquete inicial con:

1. padrón de tutores;
2. padrones de aulas relevantes;
3. declaraciones de tutores;
4. comandos recientes.

Luego reciben tokens individuales cuando cambia un padrón o llega una orden.

## Decisiones de diseño

- **ES256/P-256:** compatible con Secure Enclave, StrongBox y TEE.
- **Instantes absolutos UTC:** evita que la zona horaria del alumno altere
  ventanas.
- **Sesiones con ID:** un desbloqueo solo termina la sesión exacta.
- **Estado local:** el bloqueo puede evaluarse sin red.
- **SQLite:** reduce dependencias y facilita desarrollo local; debe sustituirse
  o protegerse adecuadamente para una operación multi-escuela.

## Límites actuales

La arquitectura todavía no incluye autenticación de operadores, permisos por
escuela, revocación de dispositivos, entrega garantizada con cursor,
observabilidad, alta disponibilidad ni gestión externa de claves. Son tareas de
la etapa de endurecimiento, no supuestos ya resueltos por el MVP.
