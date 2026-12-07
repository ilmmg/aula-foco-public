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
| Robo de acceso al backend | Autenticación y RBAC | Tutores y docentes por desafío firmado; administración pendiente. |
| Robo de la base | Cero datos personales y claves selladas | Implementado (Sprint 3); KMS/HSM pendiente. |
| Abuso de endpoints | Rate limiting y auditoría | Límites implementados; auditoría pendiente. |
| Exfiltrar datos por el canal del teléfono | Esquema WebSocket cerrado | Implementado (Sprint 3). |
| Cliente modificado/root/jailbreak | Protección nativa y heartbeat | Pendiente. |

## Criptografía

- Algoritmo: ES256, ECDSA P-256 con SHA-256.
- Firma JWS: IEEE P1363 de 64 bytes.
- `kid`: thumbprint RFC 7638 de la JWK pública.
- JSON firmado: subconjunto canónico compatible con el protocolo.
- Las claves públicas del enrolamiento son las anclas de verificación del
  dispositivo.

No usar HS256, claves privadas dentro de la app, JWK recibidas desde el token ni
algoritmos negociables por el emisor.

## Postura del backend (Sprint 3)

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
- **Identidad del dispositivo.** Un par P-256 por teléfono; la identidad es la
  huella de la clave. Enrolamiento con ticket presencial de un solo uso y
  prueba de posesión; un alumno, un dispositivo; re-enrolar revoca la clave
  anterior. El WebSocket abre con un desafío firmado.
- **Tutores y docentes.** Sesión por desafío firmado con su clave registrada,
  sin contraseñas. El relay verifica emisor, esquema y firma antes de reenviar.
- **Canal cerrado.** El teléfono solo puede enviar `auth`, `ack` y `ping`, con
  claves exactas, valores enumerados y 1 KB como máximo.
- **Límites de peticiones** por IP, por operador y por conexión.
- **Migraciones versionadas** con `PRAGMA user_version`.

### Riesgos que siguen abiertos

#### Administración sin autenticación

Las altas de escuelas, alumnos, aulas, tutores, docentes y tickets de
enrolamiento no exigen credencial. Quien llegue a esos endpoints puede emitir un
ticket y enrolar un teléfono propio. Usarlos solo desde la red de la escuela o
detrás de un proxy con acceso restringido.

#### Secretos en el proceso

`AF_ENCRYPTION_KEY` vive en la memoria del servidor: quien controle el proceso
puede abrir las claves de escuela. El sellado protege la base y sus copias, no
un servidor comprometido. El Sprint 7 mueve la firma a KMS/HSM.

#### Clave del dispositivo en software

Hasta el Sprint 2 (Android Keystore) y el Sprint 5 (Secure Enclave), la clave del
teléfono la genera el cliente en software (el simulador web la guarda en
`localStorage`). La app móvil actual todavía usa el enrolamiento anterior y no
funciona con este backend hasta el Sprint 2.

#### Transporte

En desarrollo se usa HTTP/WS sin TLS. En producción: HTTPS/WSS, `AF_CORS_ORIGINS`
con la lista de orígenes, y un proxy que fije la IP real del cliente para los
límites de peticiones.

La app del alumno del MVP habilita tráfico HTTP (`usesCleartextTraffic` en
`mobile/app.json`) solo para hablar con el servidor de desarrollo. Las firmas
protegen los mensajes, pero no la confidencialidad del canal: antes del piloto,
servir HTTPS/WSS y quitar esa opción.

#### Privacidad residual

Aunque no haya datos personales, la base relaciona seudónimos, aulas y estado de
bloqueo. Aplicar retención, borrado, consentimiento y revisión conforme a la
jurisdicción (normativa local de protección de datos personales).

## Requisitos antes de producción

- [x] Autenticación de dispositivos, tutores y docentes (Sprint 3).
- [ ] Autenticación de la administración escolar.
- [ ] RBAC y aislamiento por `schoolId` para la administración.
- [x] Claves privadas selladas en la base (Sprint 3).
- [ ] KMS/HSM para claves privadas y rotación documentada.
- [ ] TLS obligatorio, WSS y CORS restringido.
- [x] Límites de peticiones y de tamaño (Sprint 3).
- [ ] Auditoría inmutable de cambios y comandos.
- [ ] Backups cifrados y restauración probada.
- [x] Migraciones de base versionadas (Sprint 3).
- [x] Validación completa del token en el relay (Sprint 3).
- [x] Pruebas de integración HTTP/WebSocket (Sprint 3).
- [ ] Pruebas de carga.
- [ ] Revisión de privacidad, consentimiento y retención.
- [ ] Port de `core` a Swift/Kotlin con todos los vectores.
- [ ] Detección de app modificada, root/jailbreak y pérdida de heartbeat.
- [ ] Política de incidentes y revocación de dispositivos.

## Reporte responsable

No publicar claves, tokens de producción, bases, datos personales ni detalles
de un incidente explotable en un issue público. Hasta definir un canal formal,
conservar evidencia mínima y contactar a los mantenedores del proyecto de
forma privada.
