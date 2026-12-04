# Núcleo de Aula Foco en Kotlin

Port a Kotlin/JVM puro de [`core/`](../core), la implementación de referencia en
TypeScript. Decide si el teléfono se bloquea con las mismas reglas, paso a paso:
pasa el **100 %** de los vectores de conformidad (56 escenarios, 789 pasos), con
el mismo resultado y el mismo resumen (`digest`) del estado en cada paso.

Sin dependencias Android ni de producción: `java.security`, `java.util.Base64` y
`java.math`. El módulo Android del Sprint 2 lo incluye con
`implementation project(":core-kotlin")`.

## Requisitos y pruebas

- JDK 17 o superior (se usa Temurin 21).

```bash
cd core-kotlin
./gradlew test
```

En Windows: `.\gradlew.bat test`. La prueba lee `../core/vectors/conformance.json`,
así que corre desde este repositorio tal cual.

## Archivos

| Kotlin | Referencia TypeScript |
|---|---|
| `Types.kt` | `types.ts` |
| `Base64Url.kt` | `base64url.ts` |
| `CanonicalJson.kt` | `canonical-json.ts` (parser propio y estricto: no usar `org.json` ni kotlinx, que reordenan claves y convierten números) |
| `Jwk.kt`, `Jws.kt` | `jwk.ts`, `jws.ts` (firma `SHA256withECDSAinP1363Format`; el punto de cada clave se verifica a mano en la curva) |
| `Schema.kt`, `PolicyDefaults.kt` | `schema.ts`, `policy.ts` |
| `Clock.kt`, `Intervals.kt` | `clock.ts`, `intervals.ts` (aritmética en `Long`, misma fórmula de deriva) |
| `Authorization.kt`, `Engine.kt` | `authorization.ts`, `engine.ts` |
| `Digest.kt` | `digest.ts` |

## Al cambiar el núcleo

Cualquier cambio de comportamiento se hace primero en `core/` (la referencia),
se regeneran los vectores con `npm run vectors` y se ajusta este port hasta que
`./gradlew test` vuelva a pasar. El CI corre las dos cosas.
