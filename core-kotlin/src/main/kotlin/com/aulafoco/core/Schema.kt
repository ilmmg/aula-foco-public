// Validación estructural de cada carga útil (equivale a core/src/schema.ts). Rechaza claves
// desconocidas, tipos incorrectos y estructuras incoherentes (SCHEMA). Los topes configurables
// (POLICY_LIMIT) se validan en el motor.

package com.aulafoco.core

sealed interface SchemaResult<out T> {
    data class Ok<T>(val value: T) : SchemaResult<T>

    data class Err(val detail: String) : SchemaResult<Nothing>
}

object Schema {
    /** Tope de version y seq: deja margen para sumar sin salir de 2⁵³ en ninguna plataforma. */
    const val MAX_COUNTER = 1L shl 48

    /** IDs opacos y seudónimos; siempre sobre la cadena completa (matches). */
    val ID_RE = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
    val NONCE_RE = Regex("[A-Za-z0-9_-]{16,128}")

    private const val MAX_GUARDIANS = 8
    private const val MAX_TEACHERS = 64
    private const val MAX_STUDENTS = 1_000
    private const val MAX_SCOPE = 64

    private class SchemaException(message: String) : RuntimeException(message)

    private fun fail(detail: String): Nothing = throw SchemaException(detail)

    private fun <T> wrap(fn: () -> T): SchemaResult<T> = try {
        SchemaResult.Ok(fn())
    } catch (e: SchemaException) {
        SchemaResult.Err(e.message ?: "inválido")
    }

    private fun record(value: Json?, where: String): Map<String, Json> =
        (value as? Json.Obj)?.fields ?: fail("$where: se esperaba un objeto")

    private fun exactKeys(rec: Map<String, Json>, where: String, required: List<String>, optional: List<String> = emptyList()) {
        for (key in rec.keys) if (key !in required && key !in optional) fail("$where: clave no permitida \"$key\"")
        for (key in required) if (key !in rec) fail("$where: falta \"$key\"")
    }

    private fun id(value: Json?, where: String): String {
        val s = (value as? Json.Str)?.value
        if (s == null || !ID_RE.matches(s)) fail("$where: identificador inválido")
        return s
    }

    private fun time(value: Json?, where: String): Long {
        val n = (value as? Json.Num)?.value
        if (n == null || n < 0 || n > Clock.MAX_INSTANT_MS) fail("$where: instante inválido")
        return n
    }

    private fun positiveInt(value: Json?, where: String): Long {
        val n = (value as? Json.Num)?.value
        if (n == null || n < 1 || n > MAX_COUNTER) fail("$where: entero positivo inválido")
        return n
    }

    private fun version1(rec: Map<String, Json>, where: String) {
        if (rec["v"] != Json.Num(1)) fail("$where: versión no soportada")
    }

    private fun jwk(value: Json?, where: String): EcPublicJwk = Jwk.parse(value) ?: fail("$where: clave pública P-256 inválida")

    private fun list(value: Json?): List<Json>? = (value as? Json.Arr)?.items

    private fun idList(value: Json?, where: String, min: Int, max: Int): List<String> {
        val items = list(value)
        if (items == null || items.size < min || items.size > max) fail("$where: lista de $min a $max IDs")
        val out = items.mapIndexed { i, item -> id(item, "$where[$i]") }
        if (out.toSet().size != out.size) fail("$where: IDs repetidos")
        return out
    }

    fun guardianRoster(payload: Json?): SchemaResult<GuardianRosterPayload> = wrap {
        val rec = record(payload, "padrón")
        exactKeys(rec, "padrón", listOf("v", "schoolId", "studentId", "version", "iat", "grantPolicy", "guardians"))
        val grantPolicy = when (rec["grantPolicy"]) {
            Json.Str("any") -> GrantPolicy.ANY
            Json.Str("all") -> GrantPolicy.ALL
            else -> fail("padrón: grantPolicy debe ser \"any\" o \"all\"")
        }
        val items = list(rec["guardians"])
        if (items == null || items.isEmpty() || items.size > MAX_GUARDIANS) fail("padrón: de 1 a $MAX_GUARDIANS tutores")
        val guardians = items.mapIndexed { i, item ->
            val g = record(item, "tutor[$i]")
            exactKeys(g, "tutor[$i]", listOf("gid", "jwk", "status"))
            val status = when (g["status"]) {
                Json.Str("active") -> GuardianStatus.ACTIVE
                Json.Str("suspended") -> GuardianStatus.SUSPENDED
                else -> fail("tutor[$i]: estado inválido")
            }
            GuardianEntry(id(g["gid"], "tutor[$i].gid"), jwk(g["jwk"], "tutor[$i].jwk"), status)
        }
        if (guardians.map { it.gid }.toSet().size != guardians.size) fail("padrón: gid repetido")
        if (guardians.map { "${it.jwk.x}.${it.jwk.y}" }.toSet().size != guardians.size) fail("padrón: dos tutores con la misma clave")
        version1(rec, "padrón")
        GuardianRosterPayload(
            schoolId = id(rec["schoolId"], "padrón.schoolId"),
            studentId = id(rec["studentId"], "padrón.studentId"),
            version = positiveInt(rec["version"], "padrón.version"),
            iat = time(rec["iat"], "padrón.iat"),
            grantPolicy = grantPolicy,
            guardians = guardians,
        )
    }

    fun classroomRoster(payload: Json?): SchemaResult<ClassroomRosterPayload> = wrap {
        val rec = record(payload, "aula")
        exactKeys(rec, "aula", listOf("v", "schoolId", "classroomId", "version", "iat", "teachers", "students"))
        val items = list(rec["teachers"])
        if (items == null || items.size > MAX_TEACHERS) fail("aula: hasta $MAX_TEACHERS docentes")
        val teachers = items.mapIndexed { i, item ->
            val t = record(item, "docente[$i]")
            exactKeys(t, "docente[$i]", listOf("tid", "jwk"))
            TeacherEntry(id(t["tid"], "docente[$i].tid"), jwk(t["jwk"], "docente[$i].jwk"))
        }
        if (teachers.map { it.tid }.toSet().size != teachers.size) fail("aula: tid repetido")
        if (teachers.map { "${it.jwk.x}.${it.jwk.y}" }.toSet().size != teachers.size) fail("aula: dos docentes con la misma clave")
        version1(rec, "aula")
        ClassroomRosterPayload(
            schoolId = id(rec["schoolId"], "aula.schoolId"),
            classroomId = id(rec["classroomId"], "aula.classroomId"),
            version = positiveInt(rec["version"], "aula.version"),
            iat = time(rec["iat"], "aula.iat"),
            teachers = teachers,
            students = idList(rec["students"], "aula.students", 0, MAX_STUDENTS),
        )
    }

    private fun windows(value: Json?, validFrom: Long, validUntil: Long): List<Interval> {
        val items = list(value)
        if (items == null || items.isEmpty()) fail("autorización: se requiere al menos una ventana")
        var previousEnd = -1L
        return items.mapIndexed { i, item ->
            val pair = list(item)
            if (pair == null || pair.size != 2) fail("ventana[$i]: se esperaba [inicio, fin]")
            val start = time(pair[0], "ventana[$i].inicio")
            val end = time(pair[1], "ventana[$i].fin")
            if (start >= end) fail("ventana[$i]: inicio debe ser menor que fin")
            // Separadas estrictamente: dos ventanas contiguas se unirían y superarían maxWindowMs.
            if (start <= previousEnd) fail("ventana[$i]: ventanas desordenadas, superpuestas o contiguas")
            if (start < validFrom || end > validUntil) fail("ventana[$i]: fuera de la vigencia")
            previousEnd = end
            Interval(start, end)
        }
    }

    fun grant(payload: Json?): SchemaResult<GrantPayload> = wrap {
        val rec = record(payload, "autorización")
        exactKeys(
            rec,
            "autorización",
            listOf("v", "gid", "schoolId", "studentId", "seq", "iat", "validFrom", "validUntil", "windows"),
            listOf("classroomIds"),
        )
        val validFrom = time(rec["validFrom"], "autorización.validFrom")
        val validUntil = time(rec["validUntil"], "autorización.validUntil")
        if (validFrom >= validUntil) fail("autorización: validFrom debe ser menor que validUntil")
        version1(rec, "autorización")
        GrantPayload(
            gid = id(rec["gid"], "autorización.gid"),
            schoolId = id(rec["schoolId"], "autorización.schoolId"),
            studentId = id(rec["studentId"], "autorización.studentId"),
            seq = positiveInt(rec["seq"], "autorización.seq"),
            iat = time(rec["iat"], "autorización.iat"),
            validFrom = validFrom,
            validUntil = validUntil,
            windows = windows(rec["windows"], validFrom, validUntil),
            classroomIds = if ("classroomIds" in rec) idList(rec["classroomIds"], "autorización.classroomIds", 1, MAX_SCOPE) else null,
        )
    }

    fun revoke(payload: Json?): SchemaResult<RevokePayload> = wrap {
        val rec = record(payload, "revocación")
        exactKeys(rec, "revocación", listOf("v", "gid", "schoolId", "studentId", "seq", "iat"))
        version1(rec, "revocación")
        RevokePayload(
            gid = id(rec["gid"], "revocación.gid"),
            schoolId = id(rec["schoolId"], "revocación.schoolId"),
            studentId = id(rec["studentId"], "revocación.studentId"),
            seq = positiveInt(rec["seq"], "revocación.seq"),
            iat = time(rec["iat"], "revocación.iat"),
        )
    }

    fun command(payload: Json?): SchemaResult<CommandPayload> = wrap {
        val rec = record(payload, "orden")
        val common = listOf("v", "cmdId", "schoolId", "classroomId", "tid", "action", "sessionId", "iat")
        when (rec["action"]) {
            Json.Str("lock") -> {
                exactKeys(rec, "orden", common + "exp", listOf("nbf"))
                val iat = time(rec["iat"], "orden.iat")
                val exp = time(rec["exp"], "orden.exp")
                val nbf = if ("nbf" in rec) time(rec["nbf"], "orden.nbf") else null
                val start = nbf ?: iat
                if (exp <= start) fail("orden: exp debe ser posterior al inicio")
                if (nbf != null && nbf < iat) fail("orden: nbf no puede ser anterior a iat")
                version1(rec, "orden")
                CommandPayload.Lock(
                    cmdId = id(rec["cmdId"], "orden.cmdId"),
                    schoolId = id(rec["schoolId"], "orden.schoolId"),
                    classroomId = id(rec["classroomId"], "orden.classroomId"),
                    tid = id(rec["tid"], "orden.tid"),
                    sessionId = id(rec["sessionId"], "orden.sessionId"),
                    iat = iat,
                    exp = exp,
                    nbf = nbf,
                )
            }
            Json.Str("unlock") -> {
                exactKeys(rec, "orden", common)
                version1(rec, "orden")
                CommandPayload.Unlock(
                    cmdId = id(rec["cmdId"], "orden.cmdId"),
                    schoolId = id(rec["schoolId"], "orden.schoolId"),
                    classroomId = id(rec["classroomId"], "orden.classroomId"),
                    tid = id(rec["tid"], "orden.tid"),
                    sessionId = id(rec["sessionId"], "orden.sessionId"),
                    iat = time(rec["iat"], "orden.iat"),
                )
            }
            else -> fail("orden: action debe ser \"lock\" o \"unlock\"")
        }
    }

    fun time(payload: Json?): SchemaResult<TimePayload> = wrap {
        val rec = record(payload, "hora")
        exactKeys(rec, "hora", listOf("v", "t"), listOf("nonce"))
        version1(rec, "hora")
        val t = time(rec["t"], "hora.t")
        val nonce = if ("nonce" in rec) {
            val n = (rec["nonce"] as? Json.Str)?.value
            if (n == null || !NONCE_RE.matches(n)) fail("hora: nonce inválido")
            n
        } else {
            null
        }
        TimePayload(t, nonce)
    }
}
