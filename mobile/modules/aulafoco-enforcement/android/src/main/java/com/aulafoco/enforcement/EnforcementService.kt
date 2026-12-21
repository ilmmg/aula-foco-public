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
import android.database.ContentObserver
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.aulafoco.core.Base64Url
import com.aulafoco.core.IngestResult
import com.aulafoco.core.Schema
import com.aulafoco.core.TimeQuality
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
    private var socketDeviceId: String? = null
    private var socketServerUrl: String? = null
    private var reconnect: ScheduledFuture<*>? = null
    private var timeSyncRetry: ScheduledFuture<*>? = null
    private var backoffMs = INITIAL_BACKOFF_MS
    private var lastAck: String? = null
    private var lastTimeSyncAttemptMonoMs: Long? = null
    private var stopped = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            // goAsync asegura que ACTION_SHUTDOWN alcance a persistir observe antes de que salga el proceso.
            val pending = if (intent.action == Intent.ACTION_SHUTDOWN) goAsync() else null
            try {
                scheduler.execute {
                    try {
                        tick()
                    } finally {
                        pending?.finish()
                    }
                }
            } catch (_: Exception) {
                pending?.finish()
            }
        }
    }

    private val accessibilityObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) {
            try {
                scheduler.execute { evaluate(force = false) }
            } catch (_: Exception) {}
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
        try {
            contentResolver.registerContentObserver(
                Settings.Secure.getUriFor(Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES),
                false,
                accessibilityObserver,
            )
        } catch (e: Exception) {
            Log.w(TAG, "no se pudo observar accesibilidad: ${e.message}")
        }
        registerNetworkCallback()
        // observe cada ≤ 60 s y hora firmada cada ≤ 5 min (protocolo §11).
        scheduler.scheduleWithFixedDelay({ tick() }, 0, 60, TimeUnit.SECONDS)
        scheduler.scheduleWithFixedDelay({ maybeTimeSync(force = false) }, 2, 5 * 60, TimeUnit.SECONDS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val protectionChanged = intent?.action == ACTION_PROTECTION_CHANGED
        // Puede llegar con el servicio ya activo (p. ej. tras enrolar, re-enrolar o cambiar protección).
        scheduler.execute {
            val config = EngineStore.config()
            val enrollment = EngineStore.enrollment()
            if (config == null || enrollment == null || config.revoked) {
                closeSocket("sin enrolamiento activo")
                timeSyncRetry?.cancel(false)
                timeSyncRetry = null
                EngineStore.updateConnection(if (config?.revoked == true) "revoked" else "disconnected")
                stopped = true
                stopSelf()
                return@execute
            }
            stopped = false
            val changed = socketDeviceId != enrollment.deviceId || socketServerUrl != config.serverUrl
            if (changed) {
                closeSocket("enrolamiento actualizado")
                backoffMs = INITIAL_BACKOFF_MS
                lastAck = null
            }
            if (socket == null) {
                reconnect?.cancel(false)
                reconnect = null
                connect()
            }
            if (protectionChanged) {
                EngineStore.notifyStatusChanged()
                evaluate(force = true)
            }
            maybeTimeSync(force = changed)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopped = true
        try { unregisterReceiver(screenReceiver) } catch (_: Exception) {}
        try { contentResolver.unregisterContentObserver(accessibilityObserver) } catch (_: Exception) {}
        networkCallback?.let { cb ->
            try { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb) } catch (_: Exception) {}
        }
        networkCallback = null
        reconnect?.cancel(false)
        timeSyncRetry?.cancel(false)
        closeSocket("servicio detenido")
        EngineStore.updateConnection(if (EngineStore.config()?.revoked == true) "revoked" else "disconnected")
        scheduler.shutdownNow()
        super.onDestroy()
    }

    private fun registerNetworkCallback() {
        val manager = getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                try {
                    scheduler.execute {
                        if (stopped) return@execute
                        val config = EngineStore.config() ?: return@execute
                        if (config.revoked || !EngineStore.isEnrolled()) return@execute
                        if (socket == null) {
                            backoffMs = INITIAL_BACKOFF_MS
                            reconnect?.cancel(false)
                            reconnect = null
                            connect()
                        }
                        if (EngineStore.lastDecision?.clock?.quality != TimeQuality.SYNCED) {
                            maybeTimeSync(force = false)
                        }
                    }
                } catch (_: Exception) {}
            }
        }
        try {
            manager.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (e: Exception) {
            Log.w(TAG, "no se pudo registrar callback de red: ${e.message}")
        }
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
            .setSmallIcon(R.drawable.aulafoco_ic_notification)
            .setColor(ContextCompat.getColor(this, R.color.aulafoco_navy))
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

    private fun maybeTimeSync(force: Boolean) {
        val nowMono = SystemClock.elapsedRealtime()
        val last = lastTimeSyncAttemptMonoMs
        if (!force && last != null && nowMono - last < TIME_SYNC_MIN_INTERVAL_MS) {
            if (timeSyncRetry == null || timeSyncRetry?.isDone == true) {
                val waitMs = (TIME_SYNC_MIN_INTERVAL_MS - (nowMono - last)).coerceAtLeast(1_000L)
                timeSyncRetry = scheduler.schedule({ maybeTimeSync(force = false) }, waitMs, TimeUnit.MILLISECONDS)
            }
            return
        }
        timeSyncRetry?.cancel(false)
        timeSyncRetry = null
        lastTimeSyncAttemptMonoMs = nowMono
        timeSync()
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
            val result = EngineStore.ingest(token)
            if (result is IngestResult.Accepted) {
                EngineStore.recordSync(markConnected = false)
            }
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
            if (socket?.send(ack) == true) {
                lastAck = ack
                EngineStore.recordAck()
            }
        }
    }

    // ---------- WebSocket ----------

    private fun closeSocket(reason: String) {
        val old = socket
        socket = null
        socketDeviceId = null
        socketServerUrl = null
        old?.close(1000, reason)
        if (old != null && EngineStore.config()?.revoked != true) {
            EngineStore.updateConnection("disconnected")
        }
    }

    private fun connect() {
        if (stopped) return
        reconnect?.cancel(false)
        reconnect = null
        val config = EngineStore.config() ?: return
        val enrollment = EngineStore.enrollment() ?: return
        if (config.revoked) {
            EngineStore.updateConnection("revoked")
            return
        }
        try {
            EngineStore.updateConnection("connecting")
            val request = Request.Builder().url(Backend.wsUrl(config.serverUrl)).build()
            socketDeviceId = enrollment.deviceId
            socketServerUrl = config.serverUrl
            socket = Backend.http.newWebSocket(request, Listener())
        } catch (e: Exception) {
            Log.w(TAG, "no se pudo abrir WebSocket: ${e.message}")
            socket = null
            socketDeviceId = null
            socketServerUrl = null
            EngineStore.updateConnection("disconnected")
            scheduleReconnect()
        }
    }

    private fun scheduleReconnect() {
        if (stopped) return
        reconnect?.cancel(false)
        val baseDelay = backoffMs
        val jitter = if (baseDelay > 0) random.nextInt((baseDelay / 4).toInt().coerceAtLeast(1)).toLong() else 0L
        backoffMs = (backoffMs * 2).coerceAtMost(MAX_BACKOFF_MS)
        reconnect = scheduler.schedule({ connect() }, baseDelay + jitter, TimeUnit.MILLISECONDS)
    }

    private inner class Listener : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) {
            try {
                scheduler.execute {
                    try {
                        handle(webSocket, JSONObject(text))
                    } catch (e: Exception) {
                        Log.w(TAG, "mensaje del servidor inválido: ${e.message}")
                    }
                }
            } catch (_: Exception) {}
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = closed(webSocket, code, reason)

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, null)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            Log.w(TAG, "WebSocket falló: ${t.message}")
            try {
                scheduler.execute {
                    if (socket === webSocket) {
                        socket = null
                        socketDeviceId = null
                        socketServerUrl = null
                        EngineStore.updateConnection("disconnected")
                        scheduleReconnect()
                    }
                }
            } catch (_: Exception) {}
        }
    }

    private fun handle(webSocket: WebSocket, msg: JSONObject) {
        if (webSocket !== socket) return
        when (msg.optString("type")) {
            "challenge" -> {
                if (msg.optInt("v", 1) != 1) {
                    Log.w(TAG, "versión de desafío no soportada")
                    webSocket.close(1002, "versión de desafío")
                    return
                }
                val nonce = msg.getString("nonce")
                if (!Schema.NONCE_RE.matches(nonce)) {
                    Log.w(TAG, "nonce de desafío inválido")
                    webSocket.close(1002, "nonce inválido")
                    return
                }
                val enrollment = EngineStore.enrollment() ?: return
                val alias = EngineStore.keyAlias()
                val deviceId = DeviceKey.deviceId(alias)
                if (deviceId != enrollment.deviceId) {
                    Log.e(TAG, "la clave local no coincide con el enrolamiento activo")
                    closeSocket("clave inconsistente")
                    return
                }
                // La identidad sale de la clave del Keystore: se firma el desafío, nunca se manda un ID suelto.
                val auth = JSONObject()
                    .put("type", "auth")
                    .put("deviceId", deviceId)
                    .put("sig", DeviceKey.sign("af-ws-auth:v1:$nonce", alias))
                webSocket.send(auth.toString())
            }
            "sync" -> {
                backoffMs = INITIAL_BACKOFF_MS
                val tokens = msg.getJSONArray("tokens")
                for (i in 0 until tokens.length()) EngineStore.ingest(tokens.getString(i))
                EngineStore.recordSync(markConnected = true)
                lastAck = null
                evaluate(force = true)
                if (EngineStore.lastDecision?.clock?.quality != TimeQuality.SYNCED) {
                    maybeTimeSync(force = false)
                }
            }
            "token" -> {
                EngineStore.ingest(msg.getString("token"))
                EngineStore.updateConnection("connected")
                evaluate(force = false)
            }
            "pong" -> EngineStore.updateConnection("connected")
        }
    }

    private fun closed(webSocket: WebSocket, code: Int, reason: String) {
        try {
            scheduler.execute {
                if (socket !== webSocket) return@execute
                val closedDeviceId = socketDeviceId
                socket = null
                socketDeviceId = null
                socketServerUrl = null
                Log.w(TAG, "WebSocket cerrado: $code $reason")
                when (code) {
                    // La escuela enroló otro teléfono para este alumno: hace falta un QR presencial nuevo.
                    CLOSE_DEVICE_REVOKED -> {
                        if (EngineStore.markRevoked(closedDeviceId)) {
                            stopped = true
                            reconnect?.cancel(false)
                            reconnect = null
                            timeSyncRetry?.cancel(false)
                            timeSyncRetry = null
                            stopSelf()
                        }
                    }
                    // Otro proceso de este mismo teléfono tomó la conexión: no competir.
                    CLOSE_REPLACED -> EngineStore.updateConnection("disconnected")
                    else -> {
                        EngineStore.updateConnection("disconnected")
                        scheduleReconnect()
                    }
                }
            }
        } catch (_: Exception) {}
    }

    companion object {
        private const val TAG = "AulaFoco"
        private const val CHANNEL = "aulafoco_protection"
        private const val NOTIFICATION_ID = 4101
        private const val INITIAL_BACKOFF_MS = 5_000L
        private const val MAX_BACKOFF_MS = 60_000L
        private const val TIME_SYNC_MIN_INTERVAL_MS = 15_000L
        private const val CLOSE_DEVICE_REVOKED = 4004
        private const val CLOSE_REPLACED = 4005

        const val ACTION_PROTECTION_CHANGED = "com.aulafoco.enforcement.ACTION_PROTECTION_CHANGED"

        fun start(context: Context) {
            ContextCompat.startForegroundService(context, Intent(context, EnforcementService::class.java))
        }

        fun notifyProtectionChanged(context: Context) {
            EngineStore.init(context)
            val config = EngineStore.config()
            if (config == null || config.revoked || !EngineStore.isEnrolled()) return
            EngineStore.notifyStatusChanged()
            val intent = Intent(context, EnforcementService::class.java).setAction(ACTION_PROTECTION_CHANGED)
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (e: Exception) {
                Log.w(TAG, "no se pudo avisar el cambio de protección: ${e.message}")
            }
        }
    }
}
