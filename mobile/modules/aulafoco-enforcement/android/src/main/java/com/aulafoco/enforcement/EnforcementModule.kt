package com.aulafoco.enforcement

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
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
    private val statusListener: (EngineStore.StatusUpdate) -> Unit = { update ->
        val payload = mutableMapOf<String, Any?>(
            "revoked" to update.revoked,
            "connection" to connectionMap(update.connection),
        )
        appContext.reactContext?.let { ctx ->
            payload["deviceAdminEnabled"] = Platform.isDeviceAdminActive(ctx)
            payload["protectionDisabled"] = Platform.isProtectionDisabled(ctx)
        }
        sendEvent("onStatusChanged", payload)
    }
    private val revokedListener: () -> Unit = {
        sendEvent("onRevoked", mapOf("revoked" to true))
    }

    private fun connectionMap(c: EngineStore.ConnectionSnapshot): Map<String, Any?> = mapOf(
        "state" to c.state,
        "lastSyncAt" to c.lastSyncAt?.toDouble(),
        "lastAckAt" to c.lastAckAt?.toDouble(),
    )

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
        val rawConnection = EngineStore.connection
        val resolvedConnection = if (config?.revoked == true) rawConnection.copy(state = "revoked") else rawConnection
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
            "deviceAdminEnabled" to Platform.isDeviceAdminActive(ctx),
            "protectionDisabled" to Platform.isProtectionDisabled(ctx),
            "connection" to connectionMap(resolvedConnection),
            "decision" to decisionMap(if (enrollment != null) EngineStore.decide() else null),
        )
    }

    private fun open(intent: Intent): Boolean = try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: Exception) {
        false
    }

    override fun definition() = ModuleDefinition {
        Name("AulaFocoEnforcement")

        Events("onDecision", "onStatusChanged", "onRevoked")

        OnCreate {
            appContext.reactContext?.let { EngineStore.init(it) }
            EngineStore.addListener(listener)
            EngineStore.addStatusListener(statusListener)
            EngineStore.addRevokedListener(revokedListener)
        }

        OnDestroy {
            EngineStore.removeListener(listener)
            EngineStore.removeStatusListener(statusListener)
            EngineStore.removeRevokedListener(revokedListener)
        }

        AsyncFunction("getStatus") { status() }

        /**
         * Enrolamiento con el QR presencial: la clave del Keystore se registra con prueba de posesión.
         * Si ya había un enrolamiento, se crea una clave nueva (la anterior queda revocada en el servidor).
         */
        AsyncFunction("enroll") { serverUrl: String, schoolId: String, studentId: String, ticket: String ->
            val normalizedUrl = Backend.normalizeUrl(serverUrl)
            require(Regex("^https?://\\S+$", RegexOption.IGNORE_CASE).matches(normalizedUrl)) { "URL del servidor inválida" }
            require(Schema.ID_RE.matches(schoolId) && Schema.ID_RE.matches(studentId)) { "QR inválido" }
            require(Regex("^[A-Za-z0-9_-]{32}$").matches(ticket)) { "QR inválido: ticket" }
            val ctx = context
            EngineStore.init(ctx)
            val enrolled = EngineStore.isEnrolled()
            val previousAlias = EngineStore.keyAlias()
            val candidateAlias = if (enrolled) DeviceKey.newAlias() else previousAlias
            DeviceKey.ensure(candidateAlias)
            val enrollment = try {
                Backend.enroll(normalizedUrl, schoolId, studentId, ticket, candidateAlias)
            } catch (e: Exception) {
                if (candidateAlias != previousAlias) DeviceKey.delete(candidateAlias)
                throw e
            }
            try {
                EngineStore.enroll(normalizedUrl, enrollment, candidateAlias)
            } catch (e: Exception) {
                if (candidateAlias != previousAlias) DeviceKey.delete(candidateAlias)
                throw e
            }
            if (candidateAlias != previousAlias) DeviceKey.delete(previousAlias)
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

        Function("requestDeviceAdmin") {
            try {
                val activity = appContext.currentActivity?.takeUnless { it.isFinishing || it.isDestroyed }
                val targetContext = activity ?: context
                val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                    .putExtra(
                        DevicePolicyManager.EXTRA_DEVICE_ADMIN,
                        ComponentName(targetContext, AulaFocoDeviceAdminReceiver::class.java),
                    )
                    .putExtra(
                        DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                        targetContext.getString(R.string.aulafoco_device_admin_add_explanation),
                    )
                if (activity == null) {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                targetContext.startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }
    }
}
