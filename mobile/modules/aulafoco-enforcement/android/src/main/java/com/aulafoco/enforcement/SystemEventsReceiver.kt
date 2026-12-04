package com.aulafoco.enforcement

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Arranque (incluido LOCKED_BOOT_COMPLETED, antes de desbloquear), cambios de hora o zona horaria,
 * actualización de la app y alarmas del plan. Todos registran el paso del tiempo con observe: un
 * reinicio o una hora cambiada a mano nunca adelantan el desbloqueo, porque el núcleo lo detecta.
 */
class SystemEventsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        Thread {
            try {
                EngineStore.init(context)
                if (EngineStore.isEnrolled()) {
                    PlanAlarms.schedule(context, EngineStore.observe())
                    try {
                        EnforcementService.start(context)
                    } catch (e: Exception) {
                        // Android 12+ puede negar iniciar un servicio en primer plano desde segundo plano
                        // (p. ej. ante TIME_SET); el servicio de accesibilidad sigue aplicando el bloqueo.
                        Log.w(TAG, "no se pudo iniciar el servicio: ${e.message}")
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "error procesando ${intent.action}", e)
            } finally {
                pending.finish()
            }
        }.start()
    }

    companion object {
        private const val TAG = "AulaFoco"
    }
}
