package com.aulafoco.enforcement

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.aulafoco.core.Decision
import com.aulafoco.core.Schema
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * API JavaScript de la protección (Expo Modules). La app de React Native solo muestra el estado y
 * guía la configuración: la decisión vive en EngineStore y la aplican el servicio y el de accesibilidad,
 * aunque la app esté cerrada.
 */
class EnforcementModule : Module() {
    private val context: Context
        get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

    private val listener: (Decision) -> Unit = { d -> decisionMap(d)?.let { sendEvent("onDecision", it) } }

    private fun decisionMap(d: Decision?): Map<String, Any?>? = d?.let {
        mapOf(
            "locked" to it.locked,
            "reason" to it.reason.name,
            "lockedUntil" to it.lockedUntil?.toDouble(),
            "nextChangeAt" to it.nextChangeAt?.toDouble(),
            "quality" to it.clock.quality.wire,
            "now" to it.clock.now?.toDouble(),
        )
    }

    private fun status(): Map<String, Any?> {
        val ctx = context
        EngineStore.init(ctx)
        val enrollment = EngineStore.enrollment()
        val config = EngineStore.config()
        return mapOf(
            "enrolled" to (enrollment != null),
            "revoked" to (config?.revoked ?: false),
            "serverUrl" to config?.serverUrl,
            "schoolId" to enrollment?.schoolId,
            "studentId" to enrollment?.studentId,
            "deviceId" to enrollment?.deviceId,
            "accessibilityEnabled" to Platform.isAccessibilityEnabled(ctx),
            "batteryOptimizationIgnored" to Platform.isBatteryOptimizationIgnored(ctx),
            "notificationsEnabled" to Platform.areNotificationsEnabled(ctx),
            "decision" to decisionMap(if (enrollment != null) EngineStore.decide() else null),
        )
    }

    private fun open(intent: Intent) {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    override fun definition() = ModuleDefinition {
        Name("AulaFocoEnforcement")

        Events("onDecision")

        OnCreate {
            appContext.reactContext?.let { EngineStore.init(it) }
            EngineStore.addListener(listener)
        }

        OnDestroy {
            EngineStore.removeListener(listener)
        }

        AsyncFunction("getStatus") { status() }

        /**
         * Enrolamiento con el QR presencial: la clave del Keystore se registra con prueba de posesión.
         * Si ya había un enrolamiento, se crea una clave nueva (la anterior queda revocada en el servidor).
         */
        AsyncFunction("enroll") { serverUrl: String, schoolId: String, studentId: String, ticket: String ->
            require(serverUrl.startsWith("http://") || serverUrl.startsWith("https://")) { "URL del servidor inválida" }
            require(Schema.ID_RE.matches(schoolId) && Schema.ID_RE.matches(studentId)) { "QR inválido" }
            val ctx = context
            EngineStore.init(ctx)
            if (EngineStore.isEnrolled()) DeviceKey.rotate() else DeviceKey.ensure()
            val enrollment = Backend.enroll(serverUrl, schoolId, studentId, ticket)
            EngineStore.enroll(serverUrl, enrollment)
            EnforcementService.start(ctx)
            status()
        }

        AsyncFunction("startProtection") {
            EnforcementService.start(context)
        }

        Function("openAccessibilitySettings") {
            open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }

        /** Info de la app: en Android 13+ con instalación directa, ⋮ → "Permitir ajustes restringidos". */
        Function("openAppDetails") {
            open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
        }

        Function("requestIgnoreBatteryOptimizations") {
            open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}")))
        }
    }
}
