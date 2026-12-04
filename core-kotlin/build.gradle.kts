import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// Núcleo de Aula Foco en Kotlin/JVM puro: sin dependencias Android, se prueba con ./gradlew test.
// La versión de Kotlin es la misma que usa Expo SDK 58 / React Native 0.88 (2.2.0), para que el
// módulo Android del Sprint 2 lo incluya sin mezclar compiladores.

plugins {
    kotlin("jvm") version "2.2.0"
}

group = "com.aulafoco"
version = "0.1.0"

repositories {
    mavenCentral()
}

dependencies {
    // Producción: ninguna (java.security, java.util.Base64, java.math).
    // Solo pruebas: leer los vectores (JSON con formato) y JUnit.
    testImplementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation(kotlin("test-junit"))
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        allWarningsAsErrors.set(true)
    }
}

tasks.test {
    useJUnit()
    // Los vectores los genera la referencia TypeScript (npm run vectors en core/): se leen de ahí.
    systemProperty("aulafoco.vectors", rootProject.file("../core/vectors/conformance.json").absolutePath)
    testLogging {
        events("passed", "failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
        showStandardStreams = true
    }
}
