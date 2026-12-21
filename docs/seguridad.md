# Seguridad

**Documentación:** [Español](seguridad.md) · [English](en/security.md)

## Alcance

Este documento describe las garantías del núcleo y la postura real del backend
MVP. No constituye una certificación de seguridad ni una evaluación legal.

## Propiedades que el núcleo busca garantizar

- **Dos llaves:** no hay bloqueo si falta autorización válida del tutor o
  comando docente válido.
- **Reloj confiable:** la hora del sistema no puede adelantar la cota inferior
  firmada.
- **Anti-replay:** secuencias, sesiones y registro de sesiones terminadas
  impiden reactivar órdenes antiguas.
- **Scope:** un docente solo puede actuar sobre aulas y alumnos incluidos en
  padrones firmados.
- **Revocación:** la oposición de un tutor activo prevalece sobre una
  autorización.
- **Kill-switch:** la sesión y la ventana del tutor acotan la duración máxima
  del bloqueo.

La implementación exacta está en [`protocolo-nucleo.md`](protocolo-nucleo.md).

## Modelo de amenazas

| Amenaza | Control del núcleo | Estado del MVP |
|---|---|---|
| Alumno adelanta la hora | Cotas monotónicas y atestación firmada | Implementado en `core`. |
| Reenvío de desbloqueo viejo | `sessionId` y sesiones terminadas | Implementado en `core`. |
| Tercero falsifica un comando | ES256 y claves fijadas | Implementado en `core`; el relay además verifica la firma. |
| Docente de otra aula | Padrón de aula y scope | Implementado en `core`. |
| Escuela borra oposición rotando clave | Revocación conservada por secuencia | Implementado en `core`. |
| Suplantar un teléfono | Clave de dispositivo y desafío firmado | Implementado (Sprint 3). |
| Segundo teléfono para un alumno | Ticket presencial de un solo uso | Implementado (Sprint 3). |
| Robo de acceso al backend | Autenticación y RBAC | Tutores, docentes y administradores por desafío firmado + `AF_ADMIN_TOKEN` y aislamiento por `schoolId` (Sprint 7). |
| Robo de la base | Cero datos personales y claves selladas | Implementado (Sprint 3); backups cifrados (Sprint 7); KMS/HSM pendiente. |
| Abuso de endpoints | Rate limiting y auditoría | Límites (Sprint 3) y auditoría encadenada por hash (Sprint 7). |
| Exfiltrar datos por el canal del teléfono | Esquema WebSocket cerrado | Implementado (Sprint 3). |
| Cliente modificado/root/jailbreak | Protección nativa y heartbeat | Heartbeat del servidor y Device Admin opcional sin políticas (Sprint 6); detección de root/integridad pendiente. |

## Criptografía

- Algoritmo: ES256, ECDSA P-256 con SHA-256.
- Firma JWS: IEEE P1363 de 64 bytes.
- `kid`: thumbprint RFC 7638 de la JWK pública.
- JSON firmado: subconjunto canónico compatible con el protocolo.
- Las claves públicas del enrolamiento son las anclas de verificación del
  dispositivo.

No usar HS256, claves privadas dentro de la app, JWK recibidas desde el token ni
algoritmos negociables por el emisor.

## Postura del backend (Sprints 3, 6 y 7)

### Lo que ya está resuelto

- **Sin datos personales.** La base no tiene nombres, emails, teléfonos,
  documentos ni ubicaciones; una prueba (`zero-pii.test.ts`) falla si aparece
  una columna así. Los alumnos son seudónimos HMAC con `AF_PEPPER_KEY`; el ID
  interno de la escuela se usa y se descarta. Los nombres visibles viven solo en
  el navegador, en un archivo local de alias.
- **Claves privadas selladas.** Las claves de escuela y de tiempo se guardan
  cifradas con AES-256-GCM (`AF_ENCRYPTION_KEY`), con datos asociados que las
  atan a su escuela. Sin `AF_ENCRYPTION_KEY` y `AF_PEPPER_KEY` el servidor no
  arranca fuera de `--dev`.
- **Identidad del dispositivo.** Un par P-256 por teléfono (Android Keystore en
  `mobile/`); la identidad es la huella de la clave. Enrolamiento con ticket
  presencial de un solo uso y prueba de posesión; un alumno, un dispositivo;
  re-enrolar revoca la clave anterior. El WebSocket abre con un desafío firmado.
- **Tutores, docentes y administración escolar.** Sesión por desafío firmado con
  clave registrada, sin contraseñas. Fuera de `--dev`, el servidor exige
  `AF_ADMIN_TOKEN` (token maestro de instancia) para crear escuelas y registrar
  administradores; cada administrador escolar (`role: 'admin'`) queda aislado a
  su `schoolId` (RBAC). El relay verifica emisor, esquema y firma antes de
  reenviar.
- **Auditoría encadenada por hash.** Las altas, emisiones de ticket,
  enrolamientos y eventos de relay se registran en `audit_log` sin PII ni tokens
  crudos, encadenados con SHA-256 y verificables desde
  `GET /api/schools/:schoolId/audit`.
- **Heartbeat y protección visible (Sprint 6).** El servidor marca `no_signal`
  (`> 2 min` sin acuse ni actividad WS) en `GET .../status`. En Android,
  `AulaFocoDeviceAdminReceiver` (opcional, sin políticas destructivas) detecta
  su desactivación y reporta `PROTECTION_DISABLED`.
- **Canal cerrado y transporte endurecido.** El teléfono solo puede enviar
  `auth`, `ack` y `ping` (claves exactas, enums, ≤ 1 KB). En `mobile/app.json`,
  `usesCleartextTraffic` es `false` por defecto (solo se activa con
  `AF_ALLOW_CLEARTEXT=1` en `app.config.js` para desarrollo). El backend soporta
  `AF_REQUIRE_TLS=1` (HTTP `426` sin HTTPS + `HSTS`), `AF_TRUST_PROXY=1`,
  `X-Frame-Options: DENY`, `Permissions-Policy`, `X-Request-Id` y logs JSON
  (`AF_LOG_JSON=1`).
- **Límites de peticiones y tamaño** por IP, por operador y por conexión.
- **Migraciones versionadas** con `PRAGMA user_version` (esquema v3), backup
  cifrado (`scripts/backup-db.mjs`) y prueba de carga (`scripts/load-test.mjs`).

### Riesgos que siguen abiertos

#### Secretos en el proceso

`AF_ENCRYPTION_KEY`, `AF_PEPPER_KEY` y `AF_ADMIN_TOKEN` viven en la memoria del
servidor: quien controle el proceso puede abrir las claves de escuela. El
sellado protege la base y sus copias, no un servidor comprometido. Antes de
operación a escala, mover la firma a KMS/HSM.

#### Detección de integridad del cliente y hardware real

El núcleo Kotlin y el módulo nativo Android están completos, pero aún faltan las
pruebas físicas en Android 13–16 (Samsung/Xiaomi), la detección de root o APK
modificado y la implementación iOS (Sprints 4 y 5).

#### Privacidad residual y revisión legal

Aunque no haya datos personales, la base relaciona seudónimos, aulas y estado de
bloqueo. Aplicar retención, borrado, consentimiento y revisión conforme a la
jurisdicción (normativa local de protección de datos personales).

## Requisitos antes de producción

- [x] Autenticación de dispositivos, tutores y docentes (Sprint 3).
- [x] Autenticación de la administración escolar (`AF_ADMIN_TOKEN` + ES256 `role: 'admin'`, Sprint 7).
- [x] RBAC y aislamiento por `schoolId` para la administración (Sprint 7).
- [x] Claves privadas selladas en la base (Sprint 3).
- [ ] KMS/HSM para claves privadas y rotación documentada.
- [x] Soporte TLS obligatorio (`AF_REQUIRE_TLS=1`, HSTS), encabezados de seguridad, CORS y `usesCleartextTraffic: false` por defecto (Sprint 7). *(Falta desplegarlo detrás del proxy HTTPS/WSS del entorno real.)*
- [x] Límites de peticiones y de tamaño (Sprint 3).
- [x] Auditoría encadenada por hash de cambios y comandos (Sprint 7).
- [x] Backups cifrados y restauración probada en test automatizado (`scripts/backup-db.mjs`, Sprint 7).
- [x] Migraciones de base versionadas (Sprint 3 / v3 en Sprint 7).
- [x] Validación completa del token en el relay (Sprint 3).
- [x] Pruebas de integración HTTP/WebSocket y E2E (Sprint 3 / PR #1 / Sprint 7).
- [x] Script de prueba de carga (`scripts/load-test.mjs`, Sprint 7). *(Validar 1 000 conexiones en el hardware objetivo.)*
- [ ] Revisión de privacidad, consentimiento y retención.
- [x] Port de `core` a Kotlin con todos los vectores (Sprint 1). *(Falta `core-swift`, Sprint 4.)*
- [ ] Detección de app modificada y root/jailbreak *(heartbeat y Device Admin opcional ya implementados en Sprint 6)*.
- [ ] Piloto de 2 semanas en aula real, política de incidentes y firma release del APK fuera del repo.

## Reporte responsable

No publicar claves, tokens de producción, bases, datos personales ni detalles
de un incidente explotable en un issue público. Hasta definir un canal formal,
conservar evidencia mínima y contactar a los mantenedores del proyecto de
forma privada.
