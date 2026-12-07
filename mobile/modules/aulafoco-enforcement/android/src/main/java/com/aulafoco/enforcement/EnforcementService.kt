package com.aulafoco.enforcement

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.aulafoco.core.Base64Url
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * Servicio en primer plano (specialUse): mantiene el WebSocket autenticado con la escuela, la hora
 * firmada y los acuses, también con la app cerrada desde recientes. La decisión la toma siempre el
 * núcleo (EngineStore); el servicio solo le acerca mensajes y el paso del tiempo.
 */
class EnforcementService : Service() {
    private val scheduler = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "aulafoco-service") }
    private val random = SecureRandom()
    private var socket: WebSocket? = null
    private var reconnect: ScheduledFuture<*>? = null
    private var backoffMs = INITIAL_BACKOFF_MS
    private var lastAck: String? = null
    private var stopped = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            scheduler.execute { tick() }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        EngineStore.init(this)
        startInForeground()
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_USER_PRESENT)
                addAction(Intent.ACTION_SHUTDOWN)
            },
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        // observe cada ≤ 60 s y hora firmada cada ≤ 5 min (protocolo §11).
        scheduler.scheduleWithFixedDelay({ tick() }, 0, 60, TimeUnit.SECONDS)
        scheduler.scheduleWithFixedDelay({ timeSync() }, 2, 5 * 60, TimeUnit.SECONDS)
        scheduler.execute { connect() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        stopped = true
        try { unregisterReceiver(screenReceiver) } catch (_: Exception) {}
        socket?.close(1000, "servicio detenido")
        scheduler.shutdownNow()
        super.onDestroy()
    }

    private fun startInForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.aulafoco_channel_name), NotificationManager.IMPORTANCE_LOW),
            )
        }
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
        }
        val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
            .setContentTitle(getString(R.string.aulafoco_notification_title))
            .setContentText(getString(R.string.aulafoco_notification_text))
            .setOngoing(true)
            .setContentIntent(open)
            .build()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
    }

    // ---------- tiempo ----------

    private fun tick() {
        try {
            if (!EngineStore.isEnrolled()) return
            EngineStore.observe()
            evaluate(force = false)
        } catch (e: Exception) {
            Log.e(TAG, "observe falló", e)
        }
    }

    /** Sincronización precisa: nonce de 128 bits de SecureRandom, de un solo uso (protocolo §6.4). */
    private fun timeSync() {
        try {
            val config = EngineStore.config() ?: return
            val enrollment = EngineStore.enrollment() ?: return
            if (config.revoked) return
            val nonce = Base64Url.encode(ByteArray(16).also { random.nextBytes(it) })
            EngineStore.beginTimeSync(nonce)
            val token = Backend.timeSync(config.serverUrl, enrollment.schoolId, nonce)
            EngineStore.ingest(token)
            evaluate(force = false)
        } catch (e: Exception) {
            Log.w(TAG, "sincronización de hora falló: ${e.message}")
        }
    }

    // ---------- decisión y acuse ----------

    private fun evaluate(force: Boolean) {
        val decision = EngineStore.decide() ?: return
        PlanAlarms.schedule(this, decision)
        val ack = Platform.ack(this, decision).toString()
        if (force || ack != lastAck) {
            if (socket?.send(ack) == true) lastAck = ack
        }
    }

    // ---------- WebSocket ----------

    private fun connect() {
        if (stopped) return
        val config = EngineStore.config() ?: return
        if (config.revoked || !EngineStore.isEnrolled()) return
        val request = Request.Builder().url(Backend.wsUrl(config.serverUrl)).build()
        socket = Backend.http.newWebSocket(request, Listener())
    }

    private fun scheduleReconnect() {
        if (stopped) return
        reconnect?.cancel(false)
        val delay = backoffMs
        backoffMs = (backoffMs * 2).coerceAtMost(MAX_BACKOFF_MS)
        reconnect = scheduler.schedule({ connect() }, delay, TimeUnit.MILLISECONDS)
    }

    private inner class Listener : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) {
            scheduler.execute {
                try {
                    handle(webSocket, JSONObject(text))
                } catch (e: Exception) {
                    Log.w(TAG, "mensaje del servidor inválido: ${e.message}")
                }
            }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = closed(webSocket, code, reason)

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, null)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            Log.w(TAG, "WebSocket falló: ${t.message}")
            scheduler.execute { if (socket === webSocket) scheduleReconnect() }
        }
    }

    private fun handle(webSocket: WebSocket, msg: JSONObject) {
        if (webSocket !== socket) return
        when (msg.optString("type")) {
            "challenge" -> {
                // La identidad sale de la clave del Keystore: se firma el desafío, nunca se manda un ID suelto.
                val nonce = msg.getString("nonce")
                val auth = JSONObject()
                    .put("type", "auth")
                    .put("deviceId", DeviceKey.deviceId())
                    .put("sig", DeviceKey.sign("af-ws-auth:v1:$nonce"))
                webSocket.send(auth.toString())
            }
            "sync" -> {
                backoffMs = INITIAL_BACKOFF_MS
                val tokens = msg.getJSONArray("tokens")
                for (i in 0 until tokens.length()) EngineStore.ingest(tokens.getString(i))
                lastAck = null
                evaluate(force = true)
            }
            "token" -> {
                EngineStore.ingest(msg.getString("token"))
                evaluate(force = false)
            }
            "pong" -> Unit
        }
    }

    private fun closed(webSocket: WebSocket, code: Int, reason: String) {
        scheduler.execute {
            if (socket !== webSocket) return@execute
            socket = null
            Log.w(TAG, "WebSocket cerrado: $code $reason")
            when (code) {
                // La escuela enroló otro teléfono para este alumno: hace falta un QR presencial nuevo.
                CLOSE_DEVICE_REVOKED -> {
                    EngineStore.markRevoked()
                    stopped = true
                }
                // Otro proceso de este mismo teléfono tomó la conexión: no competir.
                CLOSE_REPLACED -> Unit
                else -> scheduleReconnect()
            }
        }
    }

    companion object {
        private const val TAG = "AulaFoco"
        private const val CHANNEL = "aulafoco_protection"
        private const val NOTIFICATION_ID = 4101
        private const val INITIAL_BACKOFF_MS = 5_000L
        private const val MAX_BACKOFF_MS = 60_000L
        private const val CLOSE_DEVICE_REVOKED = 4004
        private const val CLOSE_REPLACED = 4005

        fun start(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, EnforcementService::class.java))
        }
    }
}
