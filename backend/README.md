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
npm start
```

El servidor escucha en `http://localhost:3000`. El endpoint de salud es:

```bash
curl http://localhost:3000/health
```

Una base nueva crea automáticamente:

- escuela de demo: `escuela-demo`;
- aula de demo: `aula-101`, llamada `5to Grado A`.

La inicialización de demo es útil para desarrollo, pero debe desactivarse o
reemplazarse por un proceso de provisión explícito antes de producción.

## Configuración

| Variable | Por defecto | Descripción |
|---|---:|---|
| `PORT` | `3000` | Puerto HTTP y WebSocket. |
| `DB_PATH` | `./data/aulafoco.db` | Archivo SQLite persistente. |

Ejemplo:

```powershell
$env:PORT = "3000"
$env:DB_PATH = "C:\var\lib\aulafoco\aulafoco.db"
npm start
```

## Superficies expuestas

| Superficie | Ruta | Propósito |
|---|---|---|
| HTTP | `/health` | Liveness básico. |
| HTTP | `/api/*` | Escuelas, enrolamiento, padrones, sincronización, relay y acuses. |
| WebSocket | `/ws?deviceId=...` | Sincronización en tiempo real con un dispositivo enrolado. |

La referencia completa está en [`../docs/api-backend.md`](../docs/api-backend.md).

## Persistencia

SQLite contiene:

- escuelas y claves P-256 del prototipo;
- alumnos y dispositivos;
- tutores y padrón firmado;
- aulas, docentes, alumnos y padrón firmado;
- últimas declaraciones de cada tutor;
- órdenes recibidas;
- último acuse de cada dispositivo.

Las claves privadas se almacenan actualmente como JWK JSON dentro de SQLite.
Esto es aceptable únicamente para desarrollo local controlado. En producción
deben vivir en KMS/HSM o en un servicio de firma dedicado; la base no debe
contener material privado exportable.

## Flujo mínimo de integración

1. Crear o seleccionar una escuela.
2. Enrolar un dispositivo de alumno y entregar el objeto `qrData`.
3. Crear un aula y asociar docentes y alumnos.
4. Asociar tutores con su JWK público; el backend genera el padrón firmado.
5. Solicitar `POST /api/time-sync` para obtener una atestación `af-time+jws`.
6. Relevar grants/revocaciones de tutor y comandos docentes.
7. El dispositivo ingiere los tokens con `@aulafoco/core`.
8. El dispositivo informa su `Decision` mediante `POST /api/acks` o WebSocket.

## Limitaciones conocidas del MVP

- No hay autenticación ni autorización de operadores.
- CORS está abierto (`*`).
- No hay rate limiting, cuotas, paginación ni auditoría inmutable.
- Los tokens recibidos por relay se parsean para clasificar y almacenar, pero la
  validación criptográfica y de alcance debe ejecutarse en el dispositivo con
  el estado de enrolamiento.
- El WebSocket usa `deviceId` como identificador de conexión; no es una
  credencial.
- El backend arranca datos de demo automáticamente.
- No existe todavía una suite propia de pruebas HTTP/WebSocket.

No exponer este servicio directamente a Internet hasta resolver estos puntos.
