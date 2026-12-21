<p align="center">
  <img src="docs/assets/logo.webp" alt="Aula Foco" width="420">
</p>

# Aula Foco

**Documentation:** [Español](README.md) · [English](docs/en/README.md)

> **Control educativo, consentimiento primero.**
>
> Un sistema BYOD donde el bloqueo solo ocurre cuando coinciden la autorización
> de los tutores, la orden del docente y un reloj confiable.

[![Core checks](https://img.shields.io/badge/core-checks%20passing-2ea44f?style=flat-square&logo=github)](core)
[![Backend](https://img.shields.io/badge/backend-MVP-f59e0b?style=flat-square)](backend)
[![Protocol](https://img.shields.io/badge/protocol-v1%20draft-6366f1?style=flat-square)](docs/protocolo-nucleo.md)
[![Docs](https://img.shields.io/badge/docs-ES%20%2B%20EN-0ea5e9?style=flat-square)](docs)

Sistema de control parental educativo no invasivo para escuelas con modalidad
BYOD (*Bring Your Own Device*). Un docente puede solicitar el bloqueo temporal
de los teléfonos de un aula, pero el dispositivo del alumno solo aplica el
bloqueo cuando coinciden:

1. una autorización vigente de sus tutores; y
2. una orden firmada por un docente autorizado para esa aula.

La decisión se toma localmente en el teléfono del alumno con un reloj confiable.
La red sirve para distribuir mensajes, sincronizar la hora y reportar acuses;
no es necesaria para reevaluar una decisión ya recibida.

> **Estado del proyecto:** prototipo técnico / MVP. El núcleo tiene pruebas de
> conformidad; el backend tiene una API funcional para desarrollo e integración.
> No debe desplegarse en una escuela sin completar autenticación, autorización,
> gestión segura de claves, auditoría y revisión legal/operativa.

## En una mirada

| Núcleo de decisión | Distribución | Experiencia |
|---|---|---|
| TypeScript puro, portable y probado | Node.js + SQLite + HTTP/WebSocket | Web/PWA y cliente Android en evolución |
| 60 pruebas y vectores de conformidad | Padrones y mensajes firmados | Tutor, docente y alumno |

<p align="center">
  <a href="docs/README.md"><strong>Explorar la documentación</strong></a>
  ·
  <a href="docs/api-backend.md">API</a>
  ·
  <a href="docs/seguridad.md">Seguridad</a>
  ·
  <a href="docs/operaciones.md">Operaciones</a>
</p>

## Índice

- [Qué contiene](#qué-contiene)
- [Arquitectura](#arquitectura)
- [Inicio rápido](#inicio-rápido)
- [Comandos](#comandos)
- [Documentación técnica](#documentación-técnica)
- [Estado por componente](#estado-por-componente)
- [Modelo de seguridad](#modelo-de-seguridad)
- [Contribuir](#contribuir)
- [Licencia](#licencia)

## Qué contiene

| Ruta | Responsabilidad |
|---|---|
| [`core/`](core) | Núcleo portable de decisión: JWS, JSON canónico, reloj confiable, autorizaciones, sesiones y decisión de bloqueo. |
| [`backend/`](backend) | Servicio Node.js para escuelas: SQLite, emisión de hora, enrolamiento, padrones, relay, WebSocket y acuses. |
| [`web/`](web) | Aplicación Web (PWA): administración escolar (enrolamiento QR), firmas ES256 de tutores y consola docente. |
| [`mobile/`](mobile) | Aplicación móvil del alumno (Expo + Kotlin; iOS en el Sprint 5): módulo nativo `aulafoco-enforcement` con el núcleo en Kotlin, servicio en primer plano y pantalla de pausa por accesibilidad. |
| [`docs/protocolo-nucleo.md`](docs/protocolo-nucleo.md) | Especificación normativa del comportamiento que deben replicar todas las plataformas. |
| [`docs/arquitectura.md`](docs/arquitectura.md) | Componentes, flujos de datos, límites y decisiones de diseño. |
| [`docs/api-backend.md`](docs/api-backend.md) | Referencia de endpoints HTTP y del protocolo WebSocket. |
| [`docs/operaciones.md`](docs/operaciones.md) | Instalación, configuración, desarrollo, persistencia y diagnóstico. |
| [`docs/seguridad.md`](docs/seguridad.md) | Amenazas, controles actuales, riesgos del MVP y requisitos antes de producción. |
| [`docs/plan-implementacion.md`](docs/plan-implementacion.md) | Plan por sprints: repositorios de referencia, archivos, dependencias y conexiones entre módulos. |

## Arquitectura

```mermaid
flowchart LR
  G[👨‍👩‍👧 Tutor<br/>autorización] -->|JWS ES256| B[(Backend)]
  T[👩‍🏫 Docente<br/>orden] -->|JWS ES256| B
  S[🏫 Escuela<br/>padrones] -->|JWS ES256| B
  B -->|HTTP / WebSocket| D[📱 Teléfono alumno]
  B -->|hora firmada| D
  D --> C[@aulafoco/core]
  C -->|decide / plan| P[Política nativa]
  P --> D
```

```text
Tutor ──firma autorización/revocación──┐
                                       │
Docente ──firma orden lock/unlock──────┼──> Backend ──HTTP/WS──> Teléfono alumno
                                       │                         │
Escuela ──firma padrones────────────────┘                         └─ decide localmente
                                                                    con @aulafoco/core
Backend ──firma atestación de hora─────────────────────────────────┘
```

El backend conserva y distribuye mensajes firmados, pero no reemplaza la
decisión local. El módulo `core` es la referencia que deben portar iOS y
Android y sus vectores de conformidad son la fuente común de pruebas.

> **Regla de oro:** el backend transporta; el dispositivo verifica y decide.

## Inicio rápido

### Requisitos

- Node.js `>= 22.18`
- npm
- Windows, macOS o Linux

### Núcleo

```bash
cd core
npm install
npm run check
```

`check` ejecuta el typecheck y las pruebas de Node. `vectors` regenera los
vectores de conformidad:

```bash
npm run vectors
```

### Backend

```bash
cd backend
npm install
npm run check
npm run dev
```

El backend escucha por defecto en `http://localhost:3000` y crea una base
SQLite en `./data/aulafoco.db`. `npm run dev` usa claves de desarrollo fijas y
crea la escuela `escuela-demo` y el aula `aula-101`. Con datos reales se usa
`npm start`, que exige `AF_ENCRYPTION_KEY` y `AF_PEPPER_KEY`.

Variables disponibles:

| Variable | Por defecto | Uso |
|---|---:|---|
| `AF_ENCRYPTION_KEY` | obligatoria con `npm start` | Sella las claves privadas en la base. |
| `AF_PEPPER_KEY` | obligatoria con `npm start` | Deriva los seudónimos de los alumnos. |
| `PORT` | `3000` | Puerto HTTP y WebSocket. |
| `DB_PATH` | `./data/aulafoco.db` | Ruta de la base SQLite. |

Para comprobar que está activo:

```bash
curl http://localhost:3000/health
```

La referencia completa de endpoints está en [`docs/api-backend.md`](docs/api-backend.md).

## Comandos

### Raíz

| Comando | Resultado |
|---|---|
| `npm run install:all` | `npm ci` en los cuatro paquetes. |
| `npm run check` | Licencias, check de `core`, typecheck de `backend`, build de `web` y typecheck de `mobile`. Es lo mismo que corre el CI. |
| `npm run licenses` | Verifica que Aula Foco sea Apache-2.0 y que todas las dependencias tengan licencias compatibles. |
| `npm test` | Pruebas de `core`, `backend` y `mobile`. |

### `core`

| Comando | Resultado |
|---|---|
| `npm run check` | Typecheck y pruebas completas. |
| `npm test` | Pruebas del núcleo. |
| `npm run typecheck` | Verificación de tipos sin ejecutar pruebas. |
| `npm run vectors` | Regeneración de `vectors/conformance.json`. |

### `backend`

| Comando | Resultado |
|---|---|
| `npm run check` | Typecheck del backend. |
| `npm start` | Servidor HTTP y WebSocket. |
| `npm run dev` | Servidor con `node --watch`. |

## Documentación técnica

- **[Protocolo del núcleo](docs/protocolo-nucleo.md):** formato de mensajes,
  orden de validación, reloj confiable, ventanas, sesiones, kill-switch y
  política por defecto.
- **[Arquitectura](docs/arquitectura.md):** responsabilidades de cada módulo,
  persistencia, flujos y límites entre backend y dispositivo.
- **[API del backend](docs/api-backend.md):** endpoints, cuerpos, respuestas,
  códigos de error y WebSocket.
- **[Operaciones](docs/operaciones.md):** puesta en marcha, configuración,
  respaldo, actualización, pruebas y diagnóstico.
- **[Seguridad](docs/seguridad.md):** modelo de amenazas, secretos, exposición
  del MVP y checklist de endurecimiento.
- **[Plan de implementación](docs/plan-implementacion.md):** sprints técnicos,
  veredicto sobre cada repositorio open-source de referencia, dependencias
  exactas y ruta crítica.

## Estado por componente

| Componente | Estado |
|---|---|
| Protocolo del núcleo | Borrador normativo v1 documentado. |
| `core/` TypeScript | Implementación de referencia y pruebas de conformidad. |
| `core-kotlin/` | Port Kotlin/JVM: pasa el 100 % de los vectores (Sprint 1). |
| Backend | Sin datos personales, claves selladas, dispositivos y operadores autenticados por firma (Sprint 3). |
| App del tutor | Implementada en web (PWA) con firmas ES256 (Web Crypto API). |
| App del docente | Implementada en web (PWA) con control de aula y monitoreo en vivo. |
| Portal escolar / enrolamiento | Implementado en web (PWA) con generación de QR presencial. |
| Módulo nativo iOS | Pendiente: `FamilyControls`, `ManagedSettings`, `DeviceActivity`. |
| Módulo nativo Android | Sprint 2: código completo y APK compilado; falta probarlo en teléfonos físicos. |
| Autenticación del backend | Dispositivos, tutores y docentes: hecho. Administración escolar: pendiente. |
| Gestión de claves en KMS/HSM | Pendiente antes de producción. |

## Modelo de seguridad

El diseño busca que:

- una red o docente de otra aula no pueda fabricar una orden válida;
- cambiar la hora o zona horaria no adelante el reloj confiable;
- una orden vieja no reactive una sesión terminada;
- una revocación del tutor prevalezca sobre la autorización;
- el bloqueo expire por la sesión o por el fin de la ventana autorizada.

El backend no guarda datos personales, sella las claves privadas y autentica
teléfonos, tutores y docentes por firma. Todavía **no** autentica la
administración escolar ni tiene KMS/HSM, TLS obligatorio ni auditoría
inmutable. Estos límites están detallados en
[`docs/seguridad.md`](docs/seguridad.md) y son bloqueantes para un despliegue
real.

## Contribuir

1. Leer el [protocolo del núcleo](docs/protocolo-nucleo.md) antes de modificar
   reglas de decisión.
2. Mantener el comportamiento multiplataforma: cualquier cambio del núcleo debe
   incluir pruebas y, cuando corresponda, actualizar los vectores.
3. Ejecutar `npm run check` en la raíz. El CI de GitHub Actions lo corre en
   cada PR y en cada push a `master`.
4. No incluir claves privadas, bases SQLite reales, datos personales ni archivos
   de entorno en commits.
5. Documentar cambios de API, protocolo, persistencia o seguridad.
6. Si se copia código de terceros, registrarlo en
   [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) en el mismo PR.

## Licencia

Aula Foco se distribuye bajo la [Licencia Apache 2.0](LICENSE). Ver también
[`NOTICE`](NOTICE) y [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), donde
se registra todo código de terceros copiado al repositorio.
