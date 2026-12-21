package com.aulafoco.enforcement

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.AtomicFile
import com.aulafoco.core.CanonicalJson
import com.aulafoco.core.Decision
import com.aulafoco.core.DeviceState
import com.aulafoco.core.Engine
import com.aulafoco.core.Enrollment
import com.aulafoco.core.Env
import com.aulafoco.core.IngestResult
import com.aulafoco.core.Json
import com.aulafoco.core.StateCodec
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors

/**
 * Escritor único del estado (protocolo §11): toda llamada al núcleo pasa por un solo hilo, en orden:
 * leer estado y Env → llamar al núcleo → persistir con escritura atómica → publicar la decisión.
 * El archivo vive en el almacenamiento protegido del dispositivo (device-protected storage), así el
 * bloqueo se puede evaluar también después de reiniciar y antes de desbloquear la pantalla.
 */
object EngineStore {
    private val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "aulafoco-engine") }
    private val main = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArraySet<(Decision) -> Unit>()
    private val statusListeners = CopyOnWriteArraySet<(StatusUpdate) -> Unit>()
    private val revokedListeners = CopyOnWriteArraySet<() -> Unit>()

    private lateinit var app: Context
    private var state: DeviceState? = null
    @Volatile private var config: Config? = null
    @Volatile var lastDecision: Decision? = null
        private set
    @Volatile var connection: ConnectionSnapshot = ConnectionSnapshot("disconnected", null, null)
        private set

    /** Datos de conexión que no son parte del estado del núcleo. */
    data class Config(val serverUrl: String, val revoked: Boolean, val keyAlias: String = DeviceKey.DEFAULT_ALIAS)

    /** Estado real del enlace con la escuela (no se persiste: refleja esta sesión del servicio). */
    data class ConnectionSnapshot(val state: String, val lastSyncAt: Long?, val lastAckAt: Long?)

    data class StatusUpdate(val revoked: Boolean, val connection: ConnectionSnapshot)

    private fun dir(): File = app.createDeviceProtectedStorageContext().filesDir
    private fun stateFile() = AtomicFile(File(dir(), "aulafoco-state.json"))
    private fun configFile() = AtomicFile(File(dir(), "aulafoco-config.json"))

    @Synchronized
    fun init(context: Context) {
        if (::app.isInitialized) return
        app = context.applicationContext
        run {
            state = try { StateCodec.decodeBytes(stateFile().readFully()) } catch (_: Exception) { null }
            config = try { decodeConfig(configFile().readFully()) } catch (_: Exception) { null }
            if (config?.revoked == true) {
                connection = ConnectionSnapshot("revoked", null, null)
            }
        }
    }

    private fun <T> run(block: () -> T): T = executor.submit(Callable(block)).get()

    private fun write(file: AtomicFile, bytes: ByteArray) {
        val out = file.startWrite()
        try {
            out.write(bytes)
            file.finishWrite(out)
        } catch (e: Exception) {
            file.failWrite(out)
            throw e
        }
    }

    private fun encodeConfig(c: Config): ByteArray =
        CanonicalJson.canonicalBytes(
            Json.Obj(
                mapOf(
                    "v" to Json.Num(1),
                    "serverUrl" to Json.Str(c.serverUrl),
                    "revoked" to Json.Bool(c.revoked),
                    "keyAlias" to Json.Str(c.keyAlias),
                ),
            ),
        )

    private fun decodeConfig(bytes: ByteArray): Config? {
        val f = (CanonicalJson.parse(bytes) as? Json.Obj)?.fields ?: return null
        val url = (f["serverUrl"] as? Json.Str)?.value ?: return null
        val keyAlias = (f["keyAlias"] as? Json.Str)?.value?.takeIf { it.isNotBlank() } ?: DeviceKey.DEFAULT_ALIAS
        return Config(url, (f["revoked"] as? Json.Bool)?.value ?: false, keyAlias)
    }

    /** Persiste y publica. Solo desde el hilo del motor. */
    private fun commit(next: DeviceState, env: Env) {
        write(stateFile(), StateCodec.encodeBytes(next))
        state = next
        publish(Engine.decide(next, env))
    }

    private fun publish(decision: Decision) {
        val changed = decision != lastDecision
        lastDecision = decision
        if (changed) main.post { listeners.forEach { it(decision) } }
    }

    private fun publishStatus(revoked: Boolean, snap: ConnectionSnapshot) {
        val update = StatusUpdate(revoked, snap)
        main.post { statusListeners.forEach { it(update) } }
    }

    fun addListener(listener: (Decision) -> Unit) = listeners.add(listener)
    fun removeListener(listener: (Decision) -> Unit) = listeners.remove(listener)

    fun addStatusListener(listener: (StatusUpdate) -> Unit) = statusListeners.add(listener)
    fun removeStatusListener(listener: (StatusUpdate) -> Unit) = statusListeners.remove(listener)

    fun addRevokedListener(listener: () -> Unit) = revokedListeners.add(listener)
    fun removeRevokedListener(listener: () -> Unit) = revokedListeners.remove(listener)

    @Synchronized
    fun updateConnection(nextState: String, syncAt: Long? = null, ackAt: Long? = null) {
        val current = connection
        val resolvedState = if (config?.revoked == true && nextState != "revoked") "revoked" else nextState
        val updated = ConnectionSnapshot(
            state = resolvedState,
            lastSyncAt = syncAt ?: current.lastSyncAt,
            lastAckAt = ackAt ?: current.lastAckAt,
        )
        if (updated == current) return
        connection = updated
        publishStatus(config?.revoked == true, updated)
    }

    @Synchronized
    fun notifyStatusChanged() {
        val revoked = config?.revoked == true
        val snap = if (revoked) connection.copy(state = "revoked") else connection
        publishStatus(revoked, snap)
    }

    @Synchronized
    fun recordSync(timestampMs: Long = System.currentTimeMillis(), markConnected: Boolean = true) {
        val current = connection
        val nextState = when {
            config?.revoked == true -> "revoked"
            markConnected -> "connected"
            else -> current.state
        }
        val updated = current.copy(state = nextState, lastSyncAt = timestampMs)
        connection = updated
        publishStatus(config?.revoked == true, updated)
    }

    @Synchronized
    fun recordAck(timestampMs: Long = System.currentTimeMillis()) {
        val current = connection
        val updated = current.copy(lastAckAt = timestampMs)
        connection = updated
        publishStatus(config?.revoked == true, updated)
    }

    fun isEnrolled(): Boolean = run { state != null }
    fun config(): Config? = run { config }
    fun keyAlias(): String = run { config?.keyAlias ?: DeviceKey.DEFAULT_ALIAS }
    fun enrollment() = run { state?.enrollment }

    /** Enrolamiento nuevo (o re-enrolamiento): reemplaza el estado por uno vacío con las claves fijadas. */
    fun enroll(serverUrl: String, enrollment: Enrollment, keyAlias: String = DeviceKey.DEFAULT_ALIAS) = run {
        val env = EnvReader.read(app)
        val fresh = Engine.observe(Engine.createDeviceState(enrollment), env)
        val previousConfig = config
        val c = Config(Backend.normalizeUrl(serverUrl), revoked = false, keyAlias = keyAlias)
        write(configFile(), encodeConfig(c))
        try {
            write(stateFile(), StateCodec.encodeBytes(fresh))
            state = fresh
            config = c
            val snap = ConnectionSnapshot("connecting", null, null)
            connection = snap
            publish(Engine.decide(fresh, env))
            publishStatus(false, snap)
        } catch (e: Exception) {
            if (previousConfig != null) {
                try { write(configFile(), encodeConfig(previousConfig)) } catch (_: Exception) {}
            } else {
                try { configFile().delete() } catch (_: Exception) {}
            }
            throw e
        }
    }

    /**
     * La escuela reemplazó la clave de este teléfono (cierre 4004): hace falta un QR nuevo.
     * Solo aplica si el deviceId revocado coincide con el enrolamiento actual.
     */
    fun markRevoked(expectedDeviceId: String? = null): Boolean = run {
        val currentState = state ?: return@run false
        if (expectedDeviceId != null && currentState.enrollment.deviceId != expectedDeviceId) return@run false
        val current = config ?: return@run false
        if (current.revoked) return@run true
        val c = current.copy(revoked = true)
        write(configFile(), encodeConfig(c))
        config = c
        val snap = connection.copy(state = "revoked")
        connection = snap
        publishStatus(true, snap)
        main.post { revokedListeners.forEach { it() } }
        true
    }

    fun observe(): Decision? = run {
        val s = state ?: return@run null
        val env = EnvReader.read(app)
        commit(Engine.observe(s, env), env)
        lastDecision
    }

    fun beginTimeSync(nonce: String) = run {
        val s = state ?: return@run
        val env = EnvReader.read(app)
        commit(Engine.beginTimeSync(s, env, nonce), env)
    }

    fun ingest(token: String): IngestResult? = run {
        val s = state ?: return@run null
        val env = EnvReader.read(app)
        val out = Engine.ingest(s, env, token)
        // ingest siempre devuelve un estado (aun si rechaza el token, registra el paso del tiempo).
        commit(out.state, env)
        out.result
    }

    /** Decisión actual sin modificar el estado (decide es pura). */
    fun decide(): Decision? = run {
        val s = state ?: return@run null
        val d = Engine.decide(s, EnvReader.read(app))
        publish(d)
        d
    }
}
