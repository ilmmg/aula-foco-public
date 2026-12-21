// Recorre los vectores de conformidad de la referencia TypeScript (core/vectors/conformance.json) y
// exige, en cada paso, el mismo resultado (`expect`) y el mismo resumen del estado (`digest`).
// Equivale a replayVector de core/test/helpers.ts.

package com.aulafoco.core

import java.io.File
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

class ConformanceTest {
    private val doc: JsonObject by lazy {
        val path = System.getProperty("aulafoco.vectors") ?: "../core/vectors/conformance.json"
        val file = File(path)
        if (!file.exists()) fail("faltan los vectores en $path: generarlos con \"npm run vectors\" en core/")
        kotlinx.serialization.json.Json.parseToJsonElement(file.readText()) as JsonObject
    }

    /** Convierte JSON genérico (con formato) al modelo del núcleo. */
    private fun toCore(e: JsonElement): Json = when (e) {
        is JsonNull -> Json.Null
        is JsonPrimitive -> when {
            e.isString -> Json.Str(e.content)
            e.booleanOrNull != null -> Json.Bool(e.booleanOrNull!!)
            else -> Json.Num(e.longOrNull ?: error("número no entero en los vectores: $e"))
        }
        is JsonArray -> Json.Arr(e.map { toCore(it) })
        is JsonObject -> Json.Obj(e.mapValues { toCore(it.value) })
    }

    private fun str(o: JsonObject, key: String) = (o[key] as JsonPrimitive).content

    private fun long(o: JsonObject, key: String) = (o[key] as JsonPrimitive).longOrNull ?: error("$key no es entero")

    private fun env(o: JsonObject): Env {
        val e = o["env"] as JsonObject
        val auto = e["autoTime"]
        return Env(
            monoMs = long(e, "monoMs"),
            bootId = str(e, "bootId"),
            wallMs = long(e, "wallMs"),
            autoTime = if (auto == null || auto is JsonNull) null else (auto as JsonPrimitive).booleanOrNull,
        )
    }

    private fun jwk(e: JsonElement?): EcPublicJwk = Jwk.parse(e?.let { toCore(it) }) ?: error("JWK inválida en el enrolamiento")

    private fun ingestSummary(r: IngestResult): Json = when (r) {
        is IngestResult.Accepted -> Json.Obj(mapOf("ok" to Json.Bool(true), "effect" to Json.Str(r.effect.wire)))
        is IngestResult.Rejected -> Json.Obj(mapOf("ok" to Json.Bool(false), "error" to Json.Str(r.error.name)))
    }

    private fun n(v: Long?): Json = if (v == null) Json.Null else Json.Num(v)

    private fun fullDecision(d: Decision): Json = Json.Obj(
        mapOf(
            "locked" to Json.Bool(d.locked),
            "reason" to Json.Str(d.reason.name),
            "lockedUntil" to n(d.lockedUntil),
            "nextChangeAt" to n(d.nextChangeAt),
            "locks" to Json.Arr(
                d.locks.map {
                    Json.Obj(mapOf("classroomId" to Json.Str(it.classroomId), "sessionId" to Json.Str(it.sessionId), "until" to Json.Num(it.until)))
                },
            ),
            "clock" to Json.Obj(
                mapOf(
                    "now" to n(d.clock.now),
                    "lo" to n(d.clock.lo),
                    "hi" to n(d.clock.hi),
                    "quality" to Json.Str(d.clock.quality.wire),
                    "wallTrusted" to Json.Bool(d.clock.wallTrusted),
                    "wallTampered" to Json.Bool(d.clock.wallTampered),
                ),
            ),
        ),
    )

    private fun planJson(p: List<PlannedLock>): Json = Json.Arr(
        p.map {
            Json.Obj(
                mapOf(
                    "classroomId" to Json.Str(it.classroomId),
                    "sessionId" to Json.Str(it.sessionId),
                    "start" to Json.Num(it.start),
                    "end" to Json.Num(it.end),
                ),
            )
        },
    )

    private fun replay(vector: JsonObject): List<String> {
        val name = str(vector, "name")
        val failures = ArrayList<String>()
        val e = vector["enrollment"] as JsonObject
        var state = Engine.createDeviceState(
            Enrollment(str(e, "deviceId"), str(e, "studentId"), str(e, "schoolId"), jwk(e["schoolKey"]), jwk(e["timeKey"])),
            (toCore(vector["policy"]!!) as Json.Obj).fields,
        )
        (vector["steps"] as JsonArray).forEachIndexed { i, el ->
            val step = el as JsonObject
            val op = str(step, "op")
            val where = "$name paso ${i + 1} ($op)"
            var got: Json? = null
            when (op) {
                "observe" -> state = Engine.observe(state, env(step))
                "beginTimeSync" -> state = Engine.beginTimeSync(state, env(step), str(step, "nonce"))
                "ingest" -> {
                    val out = Engine.ingest(state, env(step), str(step, "token"))
                    state = out.state
                    got = ingestSummary(out.result)
                }
                "decide" -> got = fullDecision(Engine.decide(state, env(step)))
                "plan" -> got = planJson(Engine.plan(state, env(step), long(step, "horizonMs")))
                else -> fail("$where: operación desconocida")
            }
            val expect = step["expect"]
            if (expect != null) {
                val want = CanonicalJson.canonicalize(toCore(expect))
                val have = got?.let { CanonicalJson.canonicalize(it) }
                if (want != have) failures.add("$where: esperado $want, obtenido $have")
            }
            // El estado persistido (StateCodec) debe volver idéntico: mismo digest y mismos bytes.
            val bytes = StateCodec.encodeBytes(state)
            val restored = StateCodec.decodeBytes(bytes)
            if (restored == null || !restored.copy().equals(state) || !StateCodec.encodeBytes(restored).contentEquals(bytes)) {
                failures.add("$where: StateCodec no conserva el estado")
            }
            val digest = Digest.stateDigestHash(state)
            if (digest != str(step, "digest")) {
                failures.add("$where: el resumen difiere ($digest ≠ ${str(step, "digest")}): ${CanonicalJson.canonicalize(Digest.stateDigest(state))}")
            }
        }
        return failures
    }

    @Test
    fun formato() {
        assertEquals("aula-foco-conformance", str(doc, "format"))
        assertEquals(1L, long(doc, "version"))
    }

    @Test
    fun todosLosVectores() {
        val vectors = (doc["vectors"] as JsonArray).map { it as JsonObject }
        var steps = 0
        val failures = vectors.flatMap { v ->
            steps += (v["steps"] as JsonArray).size
            replay(v).take(5)
        }
        println("Conformidad: ${vectors.size} vectores, $steps pasos, ${failures.size} fallos")
        failures.take(40).forEach { println("  - $it") }
        assertTrue(failures.isEmpty(), "${failures.size} fallos de conformidad")
    }
}
