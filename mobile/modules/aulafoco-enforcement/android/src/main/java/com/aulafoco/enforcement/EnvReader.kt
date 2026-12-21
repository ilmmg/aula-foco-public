package com.aulafoco.enforcement

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import com.aulafoco.core.Env

/**
 * Lecturas de la plataforma para el núcleo. Si una lectura obligatoria falla, lanza: nunca se
 * inventan valores (un bootId o un monotónico falsos romperían las garantías del reloj).
 */
object EnvReader {
    fun read(context: Context): Env {
        val resolver = context.contentResolver
        // BOOT_COUNT existe desde API 24 (el mínimo de la app). Sin él no se puede detectar un reinicio.
        val bootCount = Settings.Global.getInt(resolver, Settings.Global.BOOT_COUNT)
        val autoTime = try {
            Settings.Global.getInt(resolver, Settings.Global.AUTO_TIME) == 1
        } catch (_: Settings.SettingNotFoundException) {
            null // El protocolo admite "desconocido"; nunca se asume true.
        }
        return Env(
            monoMs = SystemClock.elapsedRealtime(), // incluye el tiempo en suspensión
            bootId = "boot-$bootCount",
            wallMs = System.currentTimeMillis(),
            autoTime = autoTime,
        )
    }
}
