# Backend de Aula Foco

Este servicio provee la primera capa del MVP:

- `GET /health`: estado del servicio y disponibilidad de la clave de tiempo.
- `POST /v1/time`: emite un `af-time+jws` firmado con ES256. Acepta opcionalmente `{ "nonce": "..." }`.
- `POST /v1/messages`: almacena y releva mensajes JWS compactos.
- `GET /v1/messages?after=<epoch_ms>&limit=<n>`: obtiene mensajes posteriores a un instante.
- `POST /v1/messages/:id/ack`: registra el acuse de un dispositivo con `{ "deviceId": "..." }`.

## Configuración

La clave privada de la autoridad de tiempo debe ser una clave PEM EC P-256 y se configura mediante:

```powershell
$env:TIME_PRIVATE_KEY_PATH = "C:\ruta\time-private.pem"
$env:DATABASE_PATH = ".\data\aula-foco.sqlite"
npm start
```

El servicio no genera claves de producción automáticamente. Si no se configura
`TIME_PRIVATE_KEY_PATH`, `/v1/time` responde `503` en vez de emitir atestaciones
que los dispositivos no podrían verificar.
