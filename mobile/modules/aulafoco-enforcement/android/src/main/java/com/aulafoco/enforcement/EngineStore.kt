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

    private lateinit var app: Context
    private var state: DeviceState? = null
    private var config: Config? = null
    @Volatile var lastDecision: Decision? = null
        private set

    /** Datos de conexión que no son parte del estado del núcleo. */
    data class Config(val serverUrl: String, val revoked: Boolean)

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
        CanonicalJson.canonicalBytes(Json.Obj(mapOf("v" to Json.Num(1), "serverUrl" to Json.Str(c.serverUrl), "revoked" to Json.Bool(c.revoked))))

    private fun decodeConfig(bytes: ByteArray): Config? {
        val f = (CanonicalJson.parse(bytes) as? Json.Obj)?.fields ?: return null
        val url = (f["serverUrl"] as? Json.Str)?.value ?: return null
        return Config(url, (f["revoked"] as? Json.Bool)?.value ?: false)
    }

    /** Persiste y publica. Solo desde el hilo del motor. */
    private fun commit(next: DeviceState) {
        write(stateFile(), StateCodec.encodeBytes(next))
        state = next
        publish(Engine.decide(next, EnvReader.read(app)))
    }

    private fun publish(decision: Decision) {
        val changed = decision != lastDecision
        lastDecision = decision
        if (changed) main.post { listeners.forEach { it(decision) } }
    }

    fun addListener(listener: (Decision) -> Unit) = listeners.add(listener)
    fun removeListener(listener: (Decision) -> Unit) = listeners.remove(listener)

    fun isEnrolled(): Boolean = run { state != null }
    fun config(): Config? = run { config }
    fun enrollment() = run { state?.enrollment }

    /** Enrolamiento nuevo (o re-enrolamiento): reemplaza el estado por uno vacío con las claves fijadas. */
    fun enroll(serverUrl: String, enrollment: Enrollment) = run {
        val fresh = Engine.observe(Engine.createDeviceState(enrollment), EnvReader.read(app))
        val c = Config(Backend.normalizeUrl(serverUrl), revoked = false)
        write(configFile(), encodeConfig(c))
        config = c
        commit(fresh)
    }

    /** La escuela reemplazó la clave de este teléfono (cierre 4004): hace falta un QR nuevo. */
    fun markRevoked() = run {
        config?.let {
            val c = it.copy(revoked = true)
            write(configFile(), encodeConfig(c))
            config = c
        }
    }

    fun observe(): Decision? = run {
        val s = state ?: return@run null
        commit(Engine.observe(s, EnvReader.read(app)))
        lastDecision
    }

    fun beginTimeSync(nonce: String) = run {
        val s = state ?: return@run
        commit(Engine.beginTimeSync(s, EnvReader.read(app), nonce))
    }

    fun ingest(token: String): IngestResult? = run {
        val s = state ?: return@run null
        val out = Engine.ingest(s, EnvReader.read(app), token)
        // ingest siempre devuelve un estado (aun si rechaza el token, registra el paso del tiempo).
        commit(out.state)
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
