# Documentación de Aula Foco

**Idioma:** [Español](README.md) · [English](en/README.md)

> Un mapa corto para entender, ejecutar y revisar Aula Foco.

## Rutas recomendadas

### 🚀 Quiero empezar

1. [README del proyecto](../README.md)
2. [Operaciones y desarrollo](operaciones.md)
3. [API del backend](api-backend.md)

### 🧭 Quiero entender el diseño

1. [Arquitectura](arquitectura.md)
2. [Protocolo del núcleo](protocolo-nucleo.md)
3. [Seguridad](seguridad.md)

### 🛠️ Quiero contribuir

1. [Protocolo del núcleo](protocolo-nucleo.md)
2. [Arquitectura](arquitectura.md)
3. [Operaciones](operaciones.md)
4. [Seguridad](seguridad.md)
5. [Plan de implementación](plan-implementacion.md)

## Mapa de documentación

| Documento | Para quién | Qué responde |
|---|---|---|
| [Protocolo del núcleo](protocolo-nucleo.md) | Implementadores | ¿Cuándo se bloquea un teléfono y cómo se verifica? |
| [Arquitectura](arquitectura.md) | Equipo técnico | ¿Qué componente hace cada cosa? |
| [API del backend](api-backend.md) | Integradores | ¿Qué endpoints y mensajes existen? |
| [Operaciones](operaciones.md) | Desarrollo/DevOps | ¿Cómo se instala, ejecuta y diagnostica? |
| [Seguridad](seguridad.md) | Revisores | ¿Qué protege el sistema y qué falta para producción? |
| [Plan de implementación](plan-implementacion.md) | Equipo técnico | ¿Qué se construye en cada sprint, con qué dependencias y en qué orden? |
| [Vistas previas de interfaces](previews/index.html) | Revisores y equipo | ¿Cómo se ven el APK del alumno y las pantallas web (Escuela, Tutor, Docente y Simulador)? |

## Flujo de lectura

```mermaid
flowchart TD
  A[README] --> B{Objetivo}
  B -->|Implementar| C[Protocolo]
  B -->|Integrar| D[API]
  B -->|Operar| E[Operaciones]
  B -->|Revisar riesgos| F[Seguridad]
  C --> G[Arquitectura]
  D --> G
  E --> G
  F --> G
```

## Convenciones

- Los términos **DEBE**, **NO DEBE** y **PUEDE** siguen el sentido de RFC 2119.
- Los instantes son milisegundos desde epoch UTC.
- Los tokens son JWS compactos y las claves son JWK públicas P-256.
- El backend distribuye; `core` verifica y decide en el dispositivo.

La documentación en inglés vive en [`docs/en/`](en/).
