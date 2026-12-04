# Avisos de terceros

Aula Foco se distribuye bajo la [Licencia Apache 2.0](LICENSE). Este archivo
lista el código de terceros **copiado o adaptado dentro de este repositorio**,
con su licencia y su aviso de copyright, tal como esas licencias exigen.

Las dependencias que se instalan con npm, Gradle o CocoaPods no se listan aquí:
cada una trae su propia licencia en su paquete.

## Regla

- Solo se copia código bajo **MIT, BSD o Apache-2.0**. Al copiarlo, se agrega
  una entrada abajo **en el mismo PR**, con el aviso de copyright original
  textual.
- De repositorios **AGPL, GPL, PolyForm o sin licencia** no se copia nada: solo
  se estudia el patrón y se escribe código propio (ver §3 del
  [plan de implementación](docs/plan-implementacion.md#3-veredicto-por-repositorio)).

## Código incluido

### Gradle Wrapper (Apache-2.0)

- Origen: distribución oficial de Gradle 9.4.1 (https://gradle.org), tomada de la
  plantilla Android de React Native 0.88 que genera `expo prebuild`.
- Archivos de Aula Foco: `core-kotlin/gradlew`, `core-kotlin/gradlew.bat`,
  `core-kotlin/gradle/wrapper/gradle-wrapper.jar`,
  `core-kotlin/gradle/wrapper/gradle-wrapper.properties`.
- Cambios: ninguno. El CI valida que el `.jar` sea un wrapper oficial
  (`gradle/actions/setup-gradle`).

```
Copyright © 2015 the original authors.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

     https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

<!--
Plantilla para cada entrada:

### <proyecto> (<licencia>)

- Origen: <URL del repositorio> @ <commit>
- Archivos de Aula Foco que lo usan: <rutas>
- Cambios: <resumen>

```
<aviso de copyright y texto de la licencia, copiados sin modificar>
```
-->
