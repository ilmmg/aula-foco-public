# @aulafoco/core

Núcleo de decisión de bloqueo de Aula Foco: verificación de firmas (ES256), reloj confiable y máquina de estados. Es la implementación de referencia del [protocolo](../docs/protocolo-nucleo.md). El backend la usa tal cual; iOS (Swift) y Android (Kotlin) la portan y deben pasar los mismos vectores de conformidad.

No tiene dependencias en tiempo de ejecución: solo `node:crypto`.

## Uso

```ts
import { createDeviceState, observe, beginTimeSync, ingest, decide, plan } from './src/index.ts';

let state = createDeviceState({ deviceId, studentId, schoolId, schoolKey, timeKey }); // enrolamiento presencial
state = observe(state, env);                     // al arrancar, al encender la pantalla, ante cambios de hora…
state = beginTimeSync(state, env, nonce);        // al conectar: el nonce vuelve dentro de la hora firmada
({ state } = ingest(state, env, token));         // padrones, autorizaciones, órdenes del docente, hora
const d = decide(state, env);                    // { locked, reason, lockedUntil, nextChangeAt, clock }
```

`env` lo arma la plataforma con `{ monoMs, bootId, wallMs, autoTime }` (ver §6.1 del protocolo). Todas las funciones son puras: reciben el estado y devuelven uno nuevo, que la plataforma persiste.

La plataforma debe:

- generar el nonce con un generador criptográfico (≥ 128 bits);
- serializar las llamadas: leer el estado y el `env`, llamar y persistir sin intercalar otra (§11 del protocolo).

## Comandos

```bash
npm install
```

```bash
npm run check
```

```bash
npm run vectors
```

```bash
npm run mutants
```

- `check`: verifica tipos (TypeScript 7), corre todas las pruebas con `node --test` y la prueba de mutantes. Requiere Node ≥ 22.18.
- `vectors`: regenera `vectors/conformance.json` a partir de los escenarios.
- `mutants`: aplica 74 errores plausibles de un porte y verifica que los vectores, por sí solos, detecten cada uno.

## Estructura

| Archivo | Qué hace |
|---|---|
| `src/jws.ts`, `src/jwk.ts`, `src/base64url.ts`, `src/canonical-json.ts` | Perfil JWS cerrado: solo ES256, cabecera exacta, JSON canónico |
| `src/schema.ts` | Validación estructural de los 6 tipos de mensaje |
| `src/clock.ts` | Reloj confiable: cotas `[lo, hi]`, monotónico, reinicios y detección de manipulación |
| `src/authorization.ts` | Llave 1: tutores, oposición, políticas `any`/`all`, suspensión y rotación |
| `src/engine.ts` | `observe`, `beginTimeSync`, `ingest`, `decide`, `plan`; sesiones y registro de finalizadas |
| `src/digest.ts` | Resumen normativo del estado: los vectores guardan su SHA-256 en cada paso |
| `test/scenarios.ts` | 56 escenarios de punta a punta (789 pasos), que también se graban como vectores |
| `test/properties.test.ts` | 1000 mañanas con acciones adversarias al azar, que verifican `lo ≤ hora real ≤ hi`, el kill-switch y la anti-evasión |
| `scripts/mutants.ts` | Prueba de mutantes de los vectores de conformidad |
