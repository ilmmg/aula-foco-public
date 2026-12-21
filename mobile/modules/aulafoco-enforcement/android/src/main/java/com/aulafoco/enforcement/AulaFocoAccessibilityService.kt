package com.aulafoco.enforcement

import android.accessibilityservice.AccessibilityService
import android.os.Handler
import android.os.Looper
import android.telecom.TelecomManager
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import com.aulafoco.core.Decision
import java.util.concurrent.Executors

/**
 * Aplica la decisión del núcleo: si hay bloqueo, cubre la pantalla con LockOverlay. Solo recibe
 * TYPE_WINDOW_STATE_CHANGED (qué app está al frente) y nunca lee el contenido de la pantalla
 * (canRetrieveWindowContent="false").
 *
 * Exentos (llamar siempre funciona): el marcador por defecto, el marcador de emergencia y la
 * telefonía del sistema, y la interfaz del sistema (barra de notificaciones, menú de apagado y SOS).
 * La propia app NO está exenta: sus eventos se ignoran, así la pantalla de pausa no titila.
 */
class AulaFocoAccessibilityService : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "aulafoco-a11y") }
    private var overlay: LockOverlay? = null
    private var foreground: String? = null
    private val listener: (Decision) -> Unit = { apply(it) }

    private val ticker = object : Runnable {
        override fun run() {
            refresh()
            main.postDelayed(this, REFRESH_MS)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        EngineStore.init(this)
        overlay = LockOverlay(this)
        EngineStore.addListener(listener)
        main.post(ticker)
        try {
            if (EngineStore.isEnrolled() && EngineStore.config()?.revoked != true) EnforcementService.start(this)
        } catch (e: Exception) {
            Log.w(TAG, "no se pudo iniciar el servicio: ${e.message}")
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName) return // la propia pantalla de pausa (o la app) no cambia el foco
        foreground = pkg
        refresh()
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        main.removeCallbacks(ticker)
        EngineStore.removeListener(listener)
        overlay?.hide()
        worker.shutdownNow()
        super.onDestroy()
    }

    private fun exempt(pkg: String?): Boolean {
        if (pkg == null) return false
        val dialer = try { getSystemService(TelecomManager::class.java)?.defaultDialerPackage } catch (_: Exception) { null }
        return pkg == dialer || pkg in ALWAYS_EXEMPT
    }

    /** decide() corre en el hilo del motor; la ventana se toca solo en el hilo principal. */
    private fun refresh() {
        if (worker.isShutdown) return
        try {
            worker.execute {
                try {
                    val decision = EngineStore.decide() ?: return@execute
                    main.post { apply(decision) }
                } catch (e: Exception) {
                    Log.e(TAG, "decide falló", e)
                }
            }
        } catch (_: java.util.concurrent.RejectedExecutionException) {}
    }

    private fun apply(decision: Decision) {
        val view = overlay ?: return
        if (decision.locked && !exempt(foreground)) view.show(decision) else view.hide()
    }

    companion object {
        private const val TAG = "AulaFoco"
        private const val REFRESH_MS = 15_000L
        private val ALWAYS_EXEMPT = setOf(
            "com.android.phone",
            "com.android.server.telecom",
            "com.android.systemui",
            "com.android.emergency",
        )
    }
}
