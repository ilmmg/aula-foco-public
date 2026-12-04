# Backend de Aula Foco

**Documentation:** [Español](README.md) · [English](../docs/en/backend.md)

> **Backend MVP:** persistir, firmar, distribuir y observar; no decidir.

[![API](https://img.shields.io/badge/API-HTTP%20%2B%20WebSocket-0ea5e9?style=flat-square)](../docs/api-backend.md)
[![Runtime](https://img.shields.io/badge/runtime-Node.js%2022%2B-339933?style=flat-square&logo=node.js&logoColor=white)](../docs/operaciones.md)
[![Storage](https://img.shields.io/badge/storage-SQLite-003b57?style=flat-square)](../docs/arquitectura.md)

Servicio HTTP y WebSocket del MVP de Aula Foco. Administra la información de
la escuela, genera los padrones firmados, firma atestaciones de hora, almacena
declaraciones y órdenes, las entrega a los teléfonos conectados y recibe
acuses de estado.

El backend **no decide si un teléfono debe bloquearse**. Esa decisión pertenece
a [`core/`](../core) y se ejecuta en el dispositivo del alumno.

## Requisitos

- Node.js `>= 22.18` (usa `node:sqlite`)
- npm

## Desarrollo local

```bash
npm install
npm run check
npm test
npm run dev
```

`npm run dev` arranca con `--dev`: si faltan `AF_ENCRYPTION_KEY` y
`AF_PEPPER_KEY`, usa claves de desarrollo **fijas y públicas**, permite CORS
desde `http://localhost:5173` y crea la escuela `escuela-demo` con el aula
`aula-101`. Nunca usarlo con datos reales.

El servidor escucha en `http://localhost:3000`:

```bash
curl http://localhost:3000/health
```

## Producción

`npm start` **no arranca** sin las dos claves. Generar cada una con:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Guardarlas fuera del repositorio (gestor de secretos del despliegue) y con una
copia de resguardo: sin `AF_ENCRYPTION_KEY` no se pueden abrir las claves de
escuela, y sin `AF_PEPPER_KEY` el mismo alumno recibiría otro seudónimo.

## Configuración

| Variable | Por defecto | Descripción |
|---|---:|---|
| `AF_ENCRYPTION_KEY` | — (obligatoria) | 32 bytes en base64url. Sella las claves privadas en la base (AES-256-GCM). |
| `AF_PEPPER_KEY` | — (obligatoria) | 32 bytes en base64url, distinta de la anterior. Deriva los seudónimos (HMAC-SHA256). |
| `AF_CORS_ORIGINS` | ninguno | Orígenes permitidos, separados por coma. Vacío: sin CORS (misma origen o proxy). |
| `PORT` | `3000` | Puerto HTTP y WebSocket. |
| `DB_PATH` | `./data/aulafoco.db` | Archivo SQLite. Un solo proceso escribe en él. |

```powershell
$env:AF_ENCRYPTION_KEY = "<43 caracteres>"
$env:AF_PEPPER_KEY = "<43 caracteres>"
$env:DB_PATH = "C:\var\lib\aulafoco\aulafoco.db"
npm start
```

## Superficies expuestas

| Superficie | Ruta | Autenticación |
|---|---|---|
| HTTP | `/health` | Ninguna. |
| HTTP | `/api/schools/…` (altas y tickets) | **Ninguna en el MVP**: solo red de la escuela. |
| HTTP | `/api/enroll` | Ticket presencial y prueba de posesión de la clave. |
| HTTP | `/api/auth/*` | Desafío firmado con la clave del tutor o docente. |
| HTTP | `/api/grants`, `/api/revocations`, `/api/commands`, `…/status` | Sesión de tutor o docente. |
| WebSocket | `/ws` | Desafío firmado con la clave del dispositivo. |

La referencia completa está en [`../docs/api-backend.md`](../docs/api-backend.md).

## Persistencia

SQLite contiene, **sin datos personales**:

- escuelas, con sus claves privadas selladas;
- alumnos (seudónimo) y la clave pública de su único dispositivo;
- tickets de enrolamiento (solo su hash) y sesiones de operadores (solo su hash);
- tutores y docentes (ID opaco y clave pública) y los padrones firmados;
- aulas, últimas declaraciones de tutores y órdenes recibidas;
- último acuse de cada alumno.

El esquema se versiona con `PRAGMA user_version` (`src/migrate.ts`). Al
arrancar sobre una base del MVP anterior, la migración `0002_zero_pii` borra los
nombres, sella las claves privadas y obliga a re-enrolar los teléfonos (antes no
tenían clave). Conviene respaldar el archivo antes de actualizar.

## Flujo mínimo de integración

1. Crear o seleccionar una escuela.
2. Dar de alta al alumno con el ID interno de la escuela; guardar el nombre
   visible solo en el archivo local de alias.
3. Emitir un ticket de enrolamiento y mostrarlo como QR presencial.
4. El teléfono genera su clave, se enrola con el ticket y abre el WebSocket
   respondiendo el desafío.
5. Crear el aula, registrar tutores y docentes con su JWK público y agregar
   alumnos al aula.
6. Tutores y docentes inician sesión por desafío firmado y envían
   autorizaciones, revocaciones y órdenes al relay.
7. El teléfono ingiere los tokens con `@aulafoco/core` y manda su `Decision`
   como `ack` por el WebSocket.

## Limitaciones conocidas del MVP

- La administración escolar no tiene autenticación.
- Las claves privadas están selladas, pero `AF_ENCRYPTION_KEY` vive en el
  proceso; la firma en KMS/HSM queda para el Sprint 7.
- Los límites de peticiones y los desafíos viven en memoria: sirven para un solo
  proceso.
- No hay auditoría inmutable ni paginación.
- La app móvil actual usa el enrolamiento anterior y no funciona con este
  backend hasta el Sprint 2.

No exponer la administración a Internet hasta resolver estos puntos.
