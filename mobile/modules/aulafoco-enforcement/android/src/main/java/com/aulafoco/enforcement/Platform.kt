package com.aulafoco.enforcement

import android.content.ComponentName
import android.content.Context
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.aulafoco.core.Decision
import org.json.JSONObject

/** Estado de los permisos que la protección necesita. */
object Platform {
    fun isAccessibilityEnabled(context: Context): Boolean {
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val ours = ComponentName(context, AulaFocoAccessibilityService::class.java)
        return enabled.split(':').any { ComponentName.unflattenFromString(it) == ours }
    }

    fun isBatteryOptimizationIgnored(context: Context): Boolean =
        context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) ?: false

    fun areNotificationsEnabled(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    /**
     * Acuse con el esquema cerrado del backend: {type, locked, reason, lockedUntil, quality}.
     * Si el servicio de accesibilidad está apagado, el bloqueo no se puede aplicar: se informa
     * ACCESSIBILITY_OFF (locked=false) para que el docente lo vea.
     */
    fun ack(context: Context, decision: Decision): JSONObject {
        val accessibilityOff = !isAccessibilityEnabled(context)
        val locked = decision.locked && !accessibilityOff
        return JSONObject()
            .put("type", "ack")
            .put("locked", locked)
            .put("reason", if (accessibilityOff) "ACCESSIBILITY_OFF" else decision.reason.name)
            .put("lockedUntil", if (locked) decision.lockedUntil ?: JSONObject.NULL else JSONObject.NULL)
            .put("quality", decision.clock.quality.wire)
    }
}
