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

## Persistencia

Variables:

```bash
AF_ENCRYPTION_KEY=<43 caracteres>
AF_PEPPER_KEY=<43 caracteres>
DB_PATH=./data/aulafoco.db
PORT=3000
```

Respaldar las dos claves aparte de la base: sin `AF_ENCRYPTION_KEY`, un
respaldo de la base no sirve, porque las claves de escuela están selladas.

Antes de respaldar, detener el proceso o usar una copia consistente de SQLite.
Para un respaldo local simple:

```bash
sqlite3 ./data/aulafoco.db ".backup './data/aulafoco.backup.db'"
```

Para bases en archivo, el backend activa modo `WAL` y `busy_timeout = 5000`.
El esquema se crea y migra automáticamente al arrancar con `PRAGMA user_version`;
cualquier cambio de esquema debe probarse sobre una copia y documentarse en el mismo cambio.

## Actualizaciones

1. Detener el servicio.
2. Respaldar la base.
3. Actualizar el checkout y ejecutar `npm install`.
4. Ejecutar `npm run check` en `core` y `backend`.
5. Arrancar y comprobar `/health`.
6. Verificar que la base y los padrones sean accesibles.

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
