package com.aulafoco.accessibility

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

/**
 * Servicio de Accesibilidad para Aula Foco en Android.
 * Intercepta cambios de ventana en primer plano durante los periodos de bloqueo activo.
 * Permite siempre las llamadas de emergencia (911, 107, 100) y la app de llamadas para tutores.
 */
class AulaFocoAccessibilityService : AccessibilityService() {

    companion object {
        var isDeviceLocked = false
        // Paquetes exentos (aplicación de teléfono, emergencias y la propia app de Aula Foco)
        val EXEMPT_PACKAGES = setOf(
            "com.android.dialer",
            "com.google.android.dialer",
            "com.samsung.android.dialer",
            "com.android.phone",
            "com.android.server.telecom",
            "com.aulafoco.student"
        )
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (!isDeviceLocked) return
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return

        val packageName = event.packageName?.toString() ?: return

        // Si la app abierta no está exenta de la restricción, redirigir a Aula Foco
        if (!EXEMPT_PACKAGES.contains(packageName) && !packageName.contains("dialer") && !packageName.contains("phone")) {
            val launchIntent = packageManager.getLaunchIntentForPackage("com.aulafoco.student")
            launchIntent?.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                startActivity(this)
            }
        }
    }

    override fun onInterrupt() {}
}
