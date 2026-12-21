package com.aulafoco.enforcement

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.aulafoco.core.Decision
import org.json.JSONObject

/** Estado de los permisos que la protección necesita. */
object Platform {
    private const val PREFS_NAME = "aulafoco_platform"
    private const val KEY_DEVICE_ADMIN_ENABLED = "device_admin_ever_enabled"

    private fun prefs(context: Context): SharedPreferences {
        val storage = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.createDeviceProtectedStorageContext()
        } else {
            context
        }
        return storage.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    fun isAccessibilityEnabled(context: Context): Boolean {
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val ours = ComponentName(context, AulaFocoAccessibilityService::class.java)
        return enabled.split(':').any { ComponentName.unflattenFromString(it) == ours }
    }

    fun isBatteryOptimizationIgnored(context: Context): Boolean =
        context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) ?: false

    fun areNotificationsEnabled(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    fun isDeviceAdminActive(context: Context): Boolean {
        val dpm = context.getSystemService(DevicePolicyManager::class.java) ?: return false
        return dpm.isAdminActive(ComponentName(context, AulaFocoDeviceAdminReceiver::class.java))
    }

    fun wasDeviceAdminEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_DEVICE_ADMIN_ENABLED, false)

    fun markDeviceAdminEnabled(context: Context) {
        prefs(context).edit().putBoolean(KEY_DEVICE_ADMIN_ENABLED, true).apply()
    }

    fun isProtectionDisabled(context: Context): Boolean =
        wasDeviceAdminEnabled(context) && !isDeviceAdminActive(context)

    /**
     * Acuse con el esquema cerrado del backend: {type, locked, reason, lockedUntil, quality}.
     * Si el servicio de accesibilidad está apagado, se informa ACCESSIBILITY_OFF (locked=false).
     * Si el administrador de dispositivo opcional fue activado antes y luego se desactivó, se
     * informa PROTECTION_DISABLED (locked=false) para que el docente lo vea.
     */
    fun ack(context: Context, decision: Decision): JSONObject {
        val accessibilityOff = !isAccessibilityEnabled(context)
        val protectionDisabled = !accessibilityOff && isProtectionDisabled(context)
        val locked = decision.locked && !accessibilityOff && !protectionDisabled
        val reason = when {
            accessibilityOff -> "ACCESSIBILITY_OFF"
            protectionDisabled -> "PROTECTION_DISABLED"
            else -> decision.reason.name
        }
        return JSONObject()
            .put("type", "ack")
            .put("locked", locked)
            .put("reason", reason)
            .put("lockedUntil", if (locked) decision.lockedUntil ?: JSONObject.NULL else JSONObject.NULL)
            .put("quality", decision.clock.quality.wire)
    }
}
