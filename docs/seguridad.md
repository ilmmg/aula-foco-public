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
| Tercero falsifica un comando | ES256 y claves fijadas | Implementado en `core`; transporte no autenticado. |
| Docente de otra aula | Padrón de aula y scope | Implementado en `core`. |
| Escuela borra oposición rotando clave | Revocación conservada por secuencia | Implementado en `core`. |
| Robo de acceso al backend | Autenticación y RBAC | Pendiente. |
| Robo de la base | Cifrado y gestión de secretos | Pendiente. |
| Abuso de endpoints | Rate limiting y auditoría | Pendiente. |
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

## Riesgos críticos del MVP

### Sin autenticación

Los endpoints de escuelas, enrolamiento, padrones, relay y acuses no validan
identidad ni permisos. Cualquier cliente con acceso de red podría modificar
datos o enviar tokens. El MVP solo es apropiado para localhost o una red de
desarrollo aislada.

### Claves privadas en SQLite

`db.ts` guarda las claves privadas de escuela y autoridad de tiempo como JWK
JSON. Un atacante con acceso al archivo puede firmar padrones y atestaciones.
Antes de producción, mover la firma a KMS/HSM y almacenar como máximo referencias
o identificadores de clave.

### CORS y transporte

CORS permite cualquier origen y el diseño de desarrollo usa HTTP/WS sin TLS.
En producción exigir HTTPS/WSS, lista de orígenes, encabezados de seguridad y
protección contra replay en las sesiones de administración.

### WebSocket

`deviceId` no es una credencial. La conexión debe autenticarse con una
credencial de dispositivo rotatoria y asociarse al enrolamiento esperado.

### Privacidad

La base relaciona escuela, alumno, dispositivo, aula y estado de bloqueo. Debe
aplicarse minimización de datos, control de acceso, retención, borrado,
consentimiento y revisión conforme a la jurisdicción.

## Requisitos antes de producción

- [ ] Autenticación fuerte de escuela, tutores, docentes y dispositivos.
- [ ] RBAC y aislamiento por `schoolId`.
- [ ] KMS/HSM para claves privadas y rotación documentada.
- [ ] TLS obligatorio, WSS y CORS restringido.
- [ ] Rate limiting, límites de tamaño y protección anti-abuso.
- [ ] Auditoría inmutable de cambios y comandos.
- [ ] Backups cifrados y restauración probada.
- [ ] Migraciones de base versionadas.
- [ ] Validación completa del token en el relay o una política explícita y
      documentada de validación exclusivamente en el cliente.
- [ ] Pruebas de integración HTTP/WebSocket y pruebas de carga.
- [ ] Revisión de privacidad, consentimiento y retención.
- [ ] Port de `core` a Swift/Kotlin con todos los vectores.
- [ ] Detección de app modificada, root/jailbreak y pérdida de heartbeat.
- [ ] Política de incidentes y revocación de dispositivos.

## Reporte responsable

No publicar claves, tokens de producción, bases, datos personales ni detalles
de un incidente explotable en un issue público. Hasta definir un canal formal,
conservar evidencia mínima y contactar a los mantenedores del proyecto de
forma privada.
