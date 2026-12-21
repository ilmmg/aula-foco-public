package com.aulafoco.enforcement

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import com.aulafoco.core.Decision

/**
 * Despierta al teléfono cuando la decisión puede cambiar sola (nextChangeAt): inicio o fin de un
 * bloqueo. La alarma es sobre el reloj monotónico (ELAPSED_REALTIME): cambiar la hora del sistema no
 * la adelanta ni la atrasa. Es inexacta (no requiere permiso de alarmas exactas); el servicio y el de
 * accesibilidad igual reevalúan cada 60 y 15 segundos.
 */
object PlanAlarms {
    const val ACTION = "com.aulafoco.enforcement.PLAN_TICK"
    private const val MIN_DELAY_MS = 1_000L
    private const val MAX_DELAY_MS = 6 * 60 * 60 * 1_000L

    private fun intent(context: Context): PendingIntent =
        PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, SystemEventsReceiver::class.java).setAction(ACTION),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    fun schedule(context: Context, decision: Decision?) {
        val alarms = context.getSystemService(AlarmManager::class.java) ?: return
        val next = decision?.nextChangeAt
        val now = decision?.clock?.now
        if (next == null || now == null) {
            alarms.cancel(intent(context))
            return
        }
        // Un segundo de margen: llegar apenas después del cambio, no apenas antes.
        val delay = (next - now + MIN_DELAY_MS).coerceIn(MIN_DELAY_MS, MAX_DELAY_MS)
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delay, intent(context))
    }
}
