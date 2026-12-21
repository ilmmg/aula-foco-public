# Operaciones y desarrollo

**Documentación:** [Español](operaciones.md) · [English](en/operations.md)

## Instalación

### Verificación de Node

```bash
node --version
npm --version
```

El proyecto requiere Node `>= 22.18`. El backend usa `node:sqlite`, por lo que
no necesita compilar `better-sqlite3` ni instalar toolchains nativas.

### Instalar y validar

```bash
cd core
npm install
npm run check

cd ../backend
npm install
npm run check
```

## Ejecutar localmente

Desarrollo, con reinicio al cambiar archivos y claves de desarrollo fijas
(nunca con datos reales):

```bash
cd backend
npm run dev
```

Con datos reales, `npm start` exige `AF_ENCRYPTION_KEY` y `AF_PEPPER_KEY`
(32 bytes en base64url cada una, distintas) y no arranca sin ellas:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Ver [`backend/README.md`](../backend/README.md#configuración).

El backend crea el directorio de la base si no existe. No compartir el archivo
SQLite entre procesos de escritura sin una estrategia de despliegue explícita.

## Prueba rápida

```bash
curl http://localhost:3000/health
curl http://localhost:3000/api/schools
curl -X POST http://localhost:3000/api/time-sync ^
  -H "Content-Type: application/json" ^
  -d "{\"schoolId\":\"escuela-demo\",\"nonce\":\"nonce-16-caracteres\"}"
```

En PowerShell, el último comando puede escribirse así:

```powershell
Invoke-RestMethod -Method Post `
  -Uri http://localhost:3000/api/time-sync `
  -ContentType 'application/json' `
  -Body '{"schoolId":"escuela-demo","nonce":"nonce-16-caracteres"}'
```

## Persistencia, entorno y operación (piloto)

Variables de entorno:

```bash
AF_ENCRYPTION_KEY=<43 caracteres base64url>
AF_PEPPER_KEY=<43 caracteres base64url>
AF_ADMIN_TOKEN=<43 caracteres base64url, obligatoria fuera de --dev>
AF_REQUIRE_TLS=1       # rechaza HTTP sin HTTPS (426) salvo /health y emite HSTS
AF_TRUST_PROXY=1       # lee X-Forwarded-For solo detrás de un proxy de confianza
AF_LOG_JSON=1          # logs estructurados de una línea con requestId
AF_CORS_ORIGINS=https://portal.ejemplo.org
DB_PATH=./data/aulafoco.db
PORT=3000
```

Respaldar las claves aparte de la base: sin `AF_ENCRYPTION_KEY`, un respaldo de
la base no sirve porque las claves de escuela están selladas.

### Backups cifrados (WAL-safe)

```bash
node scripts/backup-db.mjs backup ./data/aulafoco.db ./backups/af.enc "$AF_ENCRYPTION_KEY"
node scripts/backup-db.mjs verify ./backups/af.enc "$AF_ENCRYPTION_KEY"
node scripts/backup-db.mjs restore ./backups/af.enc ./data/aulafoco.restored.db "$AF_ENCRYPTION_KEY"
```

El script toma una instantánea consistente con `VACUUM INTO`, la cifra con
AES-256-GCM (`AFBK1`) y verifica SHA-256 e integridad SQLite.

### Prueba de carga

```bash
node scripts/load-test.mjs --devices 1000
```

### Proxy HTTPS/WSS (ejemplo Caddy)

```caddyfile
aulafoco.ejemplo.org {
  reverse_proxy 127.0.0.1:3000
}
```

### APK Android: dev vs release

- En `mobile/app.json`, `usesCleartextTraffic` es `false` por defecto (piloto y
  producción solo HTTPS/WSS).
- Para compilar un APK de desarrollo que hable por HTTP en LAN:
  `AF_ALLOW_CLEARTEXT=1 npx expo prebuild --platform android --clean --no-install`
  (`mobile/app.config.js`).
- Para el piloto, firmar el APK release con un keystore propio **fuera del repo**
  (decisión D5) y conservar siempre la misma clave para las actualizaciones.

Para bases en archivo, el backend activa modo `WAL` y `busy_timeout = 5000`.
El esquema se crea y migra automáticamente al arrancar con `PRAGMA user_version`
(versión actual: `3`); cualquier cambio de esquema debe probarse sobre una copia
y documentarse en el mismo cambio.

## Actualizaciones

1. Detener el servicio.
2. Respaldar la base con `scripts/backup-db.mjs backup`.
3. Actualizar el checkout y ejecutar `npm run install:all`.
4. Ejecutar `npm run check` y `npm test` en la raíz.
5. Arrancar y comprobar `/health` (`schemaVersion: 3`, `ok: true`).
6. Verificar la cadena de auditoría en `GET /api/schools/:schoolId/audit`.

No actualizar directamente en una base de producción sin una estrategia de
rollback. El MVP no tiene migraciones reversibles ni alta disponibilidad.

## Diagnóstico

| Síntoma | Comprobaciones |
|---|---|
| No arranca | `AF_ENCRYPTION_KEY` y `AF_PEPPER_KEY` (el mensaje lo indica), versión de Node, `DB_PATH`, permisos del directorio y puerto ocupado. |
| `/health` no responde | Proceso activo, `PORT`, firewall local y logs de arranque. |
| `404` de escuela | Confirmar `schoolId` y revisar `GET /api/schools`. |
| No llega un token | Dispositivo enrolado, WebSocket conectado y alcance del aula/alumno. |
| El cliente rechaza un token | Verificar `kid`, clave pública fijada, tipo, firma, JSON canónico y scope. |
| Acuse ausente | Revisar el código de cierre del WebSocket (`4001` clave no enrolada, `4002` mensaje fuera del esquema, `4003` desafío sin responder) y el estado del dispositivo. |

## Observabilidad mínima recomendada

El MVP escribe eventos de arranque y errores básicos en stdout/stderr. Para
operación real se necesita agregar:

- logs estructurados con request ID;
- métricas de conexiones, tokens, latencia y errores;
- auditoría de cambios de padrones y operadores;
- alertas por fallas de firma, reloj o entrega;
- health checks separados para proceso, SQLite y capacidad de firmar.

## Datos sensibles

No registrar en logs:

- claves privadas;
- QR de enrolamiento;
- tokens completos si contienen datos operativos;
- nombres, DNI u otros datos personales innecesarios.

Usar redacción y retención limitada. La base local contiene relaciones entre
alumnos, dispositivos y escuela y debe tratarse como dato sensible.
