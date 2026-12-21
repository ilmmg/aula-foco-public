package com.aulafoco.enforcement

import com.aulafoco.core.EcPublicJwk
import com.aulafoco.core.Enrollment
import com.aulafoco.core.Jwk
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/** Llamadas HTTP al backend escolar. Siempre fuera del hilo principal. */
object Backend {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .pingInterval(30, TimeUnit.SECONDS)
        .build()

    private val JSON_TYPE = "application/json".toMediaType()

    class BackendException(message: String) : Exception(message)

    fun normalizeUrl(url: String): String = url.trim().trimEnd('/')

    fun wsUrl(serverUrl: String): String =
        normalizeUrl(serverUrl).replaceFirst(Regex("^http", RegexOption.IGNORE_CASE), "ws") + "/ws"

    private fun post(serverUrl: String, path: String, body: JSONObject): JSONObject {
        val request = Request.Builder()
            .url(normalizeUrl(serverUrl) + path)
            .post(body.toString().toRequestBody(JSON_TYPE))
            .build()
        http.newCall(request).execute().use { response ->
            val text = response.body?.string() ?: ""
            val json = try { JSONObject(text) } catch (_: Exception) { throw BackendException("HTTP ${response.code}: respuesta inválida") }
            if (!response.isSuccessful || !json.optBoolean("ok")) {
                val message = json.optString("error").takeIf { it.isNotBlank() && it != "null" } ?: "HTTP ${response.code}"
                throw BackendException(message)
            }
            return json
        }
    }

    private fun jwk(o: JSONObject?): EcPublicJwk {
        if (o == null || o.optString("kty") != "EC" || o.optString("crv") != "P-256") {
            throw BackendException("clave inválida en la respuesta")
        }
        val x = o.opt("x") as? String ?: throw BackendException("clave inválida en la respuesta")
        val y = o.opt("y") as? String ?: throw BackendException("clave inválida en la respuesta")
        val k = EcPublicJwk(x, y)
        if (!Jwk.isValidPoint(k)) throw BackendException("clave inválida en la respuesta")
        return k
    }

    /**
     * Enrolamiento con el ticket del QR presencial. Envía la clave pública del Keystore y la prueba de
     * posesión. Devuelve el enrolamiento, con las claves de la escuela y del tiempo que quedan fijadas.
     */
    fun enroll(
        serverUrl: String,
        schoolId: String,
        studentId: String,
        ticket: String,
        keyAlias: String = DeviceKey.DEFAULT_ALIAS,
    ): Enrollment {
        val pub = DeviceKey.publicJwk(keyAlias)
        val body = JSONObject()
            .put("schoolId", schoolId)
            .put("studentId", studentId)
            .put("ticket", ticket)
            .put("deviceKey", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", pub.x).put("y", pub.y))
            .put("proof", DeviceKey.sign("af-enroll:v1:$schoolId:$studentId:$ticket", keyAlias))
        val e = post(serverUrl, "/api/enroll", body).getJSONObject("enrollment")
        val enrollment = Enrollment(
            deviceId = e.getString("deviceId"),
            studentId = e.getString("studentId"),
            schoolId = e.getString("schoolId"),
            schoolKey = jwk(e.optJSONObject("schoolKey")),
            timeKey = jwk(e.optJSONObject("timeKey")),
        )
        if (enrollment.deviceId != Jwk.thumbprint(pub) || enrollment.studentId != studentId || enrollment.schoolId != schoolId) {
            throw BackendException("el enrolamiento devuelto no corresponde a este teléfono")
        }
        return enrollment
    }

    /** Atestación de hora firmada con el nonce pedido (sincronización precisa). */
    fun timeSync(serverUrl: String, schoolId: String, nonce: String): String =
        post(serverUrl, "/api/time-sync", JSONObject().put("schoolId", schoolId).put("nonce", nonce)).getString("token")
}
