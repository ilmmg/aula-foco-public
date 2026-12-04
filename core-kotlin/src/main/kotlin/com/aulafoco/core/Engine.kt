// Motor de decisión del dispositivo del alumno (equivale a core/src/engine.ts). Funciones puras:
// reciben el estado persistido y las lecturas de la plataforma (Env) y devuelven un estado nuevo;
// nunca leen la hora ni la red por su cuenta.
//
//   observe(estado, env)              → registra el paso del tiempo, reinicios y saltos de reloj
//   beginTimeSync(estado, env, nonce) → prepara una sincronización precisa de hora
//   ingest(estado, env, token)        → incorpora un mensaje firmado (nunca lanza por el contenido)
//   decide(estado, env)               → ¿bloquear ahora? ¿hasta cuándo?
//   plan(estado, env, horizonte)      → bloqueos previstos (alarmas Android, horarios iOS)
//
// Un bloqueo exige las dos llaves: una sesión firmada por un docente del aula (llave 2) y una ventana
// autorizada por los tutores (llave 1) que contenga la hora confiable actual.
// La plataforma DEBE serializar las llamadas: leer estado y Env, llamar y persistir sin intercalar otra.

package com.aulafoco.core

import kotlin.math.max
import kotlin.math.min

object Engine {
    /** Salto máximo de seq por declaración: impide agotar el contador con un valor enorme. */
    const val MAX_SEQ_STEP = 1L shl 20

    fun sessionKey(classroomId: String, sessionId: String): String = "$classroomId/$sessionId"

    /** Sesiones en orden determinista (clave por unidades UTF-16; los IDs son ASCII). */
    private fun sortedSessions(state: DeviceState): List<StoredSession> =
        state.sessions.keys.sorted().map { state.sessions.getValue(it) }

    private fun assertEnv(env: Env) {
        Clock.validateEnv(env)?.let { throw IllegalArgumentException("env: $it") }
    }

    private fun accept(state: DeviceState, type: MessageType, effect: IngestEffect) =
        IngestOutcome(state, IngestResult.Accepted(type, effect))

    private fun reject(state: DeviceState, type: MessageType?, error: IngestError, detail: String) =
        IngestOutcome(state, IngestResult.Rejected(type, error, detail))

    private fun verifiedBy(jws: ParsedJws, jwk: EcPublicJwk): Boolean {
        val key = Jwk.publicKey(jwk) ?: return false
        return Jws.verifySignature(jws, key)
    }

    /**
     * Hasta cuándo recordar una sesión terminada: cualquier orden de bloqueo de esa sesión emitida antes
     * de ahora vence, como mucho, en ahora + maxClockSkewMs + maxPlanAheadMs + maxSessionMs.
     */
    private fun keepUntilFrom(now: Long?, policy: Policy, atLeast: Long = 0): Long? {
        if (now == null) return null
        return max(atLeast, now + policy.maxClockSkewMs + policy.maxPlanAheadMs + policy.maxSessionMs)
    }

    private fun hasTombstone(state: DeviceState, classroomId: String, sessionId: String): Boolean =
        state.ended.any { it.classroomId == classroomId && it.sessionId == sessionId }

    /** Termina sesiones (por clave), en orden determinista, dejando su registro de finalizadas. */
    private fun endSessions(state: DeviceState, keys: List<String>, now: Long?): DeviceState {
        if (keys.isEmpty()) return state
        val ended = state.ended.toMutableList()
        for (key in keys.sorted()) {
            val s = state.sessions[key] ?: continue
            ended.add(EndedSession(s.sessionId, s.classroomId, EndedKind.ENDED, keepUntilFrom(now, state.policy, s.exp)))
        }
        return trimEnded(state.copy(sessions = state.sessions - keys.toSet(), ended = ended))
    }

    /**
     * Si el registro supera maxEndedSessions se descartan primero los desbloqueos anticipados
     * ('precancel', del más viejo al más nuevo) y luego las finalizadas con keepUntil más temprano
     * (null cuenta como el más tardío); en empate, la más vieja.
     */
    private fun trimEnded(state: DeviceState): DeviceState {
        val max = state.policy.maxEndedSessions
        val n = state.ended.size
        if (n <= max) return state
        val order = state.ended.withIndex().sortedWith(
            compareBy<IndexedValue<EndedSession>> { if (it.value.kind == EndedKind.PRECANCEL) 0 else 1 }
                .thenBy { it.value.keepUntil ?: CanonicalJson.MAX_SAFE_INTEGER }
                .thenBy { it.index },
        )
        val drop = order.take((n - max).toInt()).map { it.index }.toSet()
        return state.copy(ended = state.ended.filterIndexed { i, _ -> i !in drop })
    }

    /** Mantenimiento: vence sesiones, fija keepUntil pendientes y poda el registro. Lo hacen observe e ingest. */
    private fun housekeep(state: DeviceState, env: Env): DeviceState {
        val now = Clock.read(state.clock, env, state.policy).now ?: return trimEnded(state)
        val expired = sortedSessions(state).filter { now >= it.exp }.map { sessionKey(it.classroomId, it.sessionId) }
        var next = endSessions(state, expired, now)
        val ended = next.ended
            .map { if (it.keepUntil == null) it.copy(keepUntil = keepUntilFrom(now, next.policy)) else it }
            .filter { it.keepUntil == null || now < it.keepUntil }
        next = next.copy(ended = ended)
        return trimEnded(next)
    }

    // ---------- API pública ----------

    fun createDeviceState(enrollment: Enrollment, policyOverrides: Map<String, Json> = emptyMap()): DeviceState {
        for ((name, value) in listOf("deviceId" to enrollment.deviceId, "studentId" to enrollment.studentId, "schoolId" to enrollment.schoolId)) {
            require(Schema.ID_RE.matches(value)) { "enrolamiento: $name inválido" }
        }
        require(Jwk.isValidPoint(enrollment.schoolKey)) { "enrolamiento: clave de la escuela inválida" }
        require(Jwk.isValidPoint(enrollment.timeKey)) { "enrolamiento: clave de la autoridad de tiempo inválida" }
        return DeviceState(
            enrollment = StoredEnrollment(
                deviceId = enrollment.deviceId,
                studentId = enrollment.studentId,
                schoolId = enrollment.schoolId,
                schoolKey = enrollment.schoolKey,
                timeKey = enrollment.timeKey,
                schoolKid = Jwk.thumbprint(enrollment.schoolKey),
                timeKid = Jwk.thumbprint(enrollment.timeKey),
            ),
            policy = PolicyDefaults.resolve(policyOverrides),
            clock = Clock.EMPTY,
            guardianRoster = null,
            classrooms = emptyMap(),
            statements = emptyMap(),
            sessions = emptyMap(),
            ended = emptyList(),
        )
    }

    /** Registra el paso del tiempo y hace mantenimiento. La plataforma lo llama al arrancar, al encender la
     *  pantalla, ante cambios de hora o zona horaria, al apagarse y periódicamente, y persiste el resultado. */
    fun observe(state: DeviceState, env: Env): DeviceState {
        assertEnv(env)
        return housekeep(state.copy(clock = Clock.advance(state.clock, env, state.policy)), env)
    }

    /** Inicia una sincronización precisa. El nonce DEBE salir de un generador criptográfico (≥ 128 bits). */
    fun beginTimeSync(state: DeviceState, env: Env, nonce: String): DeviceState {
        require(Schema.NONCE_RE.matches(nonce)) { "nonce inválido" }
        val observed = observe(state, env)
        return observed.copy(clock = Clock.beginSync(observed.clock, env, nonce))
    }

    fun ingest(state: DeviceState, env: Env, token: Any?): IngestOutcome {
        val observed = observe(state, env)
        return try {
            when (val parsed = Jws.parse(token, observed.policy.maxTokenLength)) {
                is JwsParseResult.Err -> reject(observed, null, parsed.error, parsed.detail)
                is JwsParseResult.Ok -> {
                    val jws = parsed.value
                    val outcome = when (jws.typ) {
                        MessageType.GUARDIANS -> ingestGuardianRoster(observed, jws)
                        MessageType.CLASSROOM -> ingestClassroom(observed, env, jws)
                        MessageType.GRANT, MessageType.REVOKE -> ingestStatement(observed, jws)
                        MessageType.CMD -> ingestCommand(observed, env, jws)
                        MessageType.TIME -> ingestTime(observed, env, jws)
                    }
                    if (outcome.result is IngestResult.Accepted) outcome.copy(state = housekeep(outcome.state, env)) else outcome
                }
            }
        } catch (e: Exception) {
            // Defensa en profundidad: un token jamás debe tumbar al llamador.
            reject(observed, null, IngestError.MALFORMED, "error interno: ${e.message ?: "desconocido"}")
        }
    }

    // ---------- mensajes de la escuela ----------

    private fun ingestGuardianRoster(state: DeviceState, jws: ParsedJws): IngestOutcome {
        val type = jws.typ
        val enrollment = state.enrollment
        if (jws.kid != enrollment.schoolKid) return reject(state, type, IngestError.UNKNOWN_SIGNER, "el padrón lo firma la escuela")
        if (!verifiedBy(jws, enrollment.schoolKey)) return reject(state, type, IngestError.BAD_SIGNATURE, "firma inválida")
        val roster = when (val parsed = Schema.guardianRoster(jws.payload)) {
            is SchemaResult.Err -> return reject(state, type, IngestError.SCHEMA, parsed.detail)
            is SchemaResult.Ok -> parsed.value
        }
        if (roster.schoolId != enrollment.schoolId || roster.studentId != enrollment.studentId) {
            return reject(state, type, IngestError.WRONG_SCOPE, "el padrón es de otra escuela o de otro alumno")
        }
        val current = state.guardianRoster
        if (current != null && roster.version < current.version) {
            return reject(state, type, IngestError.ROLLBACK, "versión ${roster.version} < ${current.version}")
        }
        if (current != null && roster.version == current.version) return accept(state, type, IngestEffect.NO_OP)

        val guardians = roster.guardians.map { StoredGuardian(it.gid, it.jwk, Jwk.thumbprint(it.jwk), it.status) }
        val gids = guardians.map { it.gid }
        val kids = guardians.map { it.kid }
        // Se olvidan las declaraciones de tutores que ya no figuran ni por gid ni por clave (baja explícita).
        val statements = LinkedHashMap<String, StoredStatement>()
        for (gid in state.statements.keys.sorted()) {
            val statement = state.statements.getValue(gid)
            if (gid in gids || statement.kid in kids) statements[gid] = statement
        }
        return accept(
            state.copy(guardianRoster = StoredGuardianRoster(roster.version, roster.iat, roster.grantPolicy, guardians), statements = statements),
            type,
            IngestEffect.ROSTER_UPDATED,
        )
    }

    private fun ingestClassroom(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
        val type = jws.typ
        val enrollment = state.enrollment
        if (jws.kid != enrollment.schoolKid) return reject(state, type, IngestError.UNKNOWN_SIGNER, "el padrón del aula lo firma la escuela")
        if (!verifiedBy(jws, enrollment.schoolKey)) return reject(state, type, IngestError.BAD_SIGNATURE, "firma inválida")
        val roster = when (val parsed = Schema.classroomRoster(jws.payload)) {
            is SchemaResult.Err -> return reject(state, type, IngestError.SCHEMA, parsed.detail)
            is SchemaResult.Ok -> parsed.value
        }
        if (roster.schoolId != enrollment.schoolId) return reject(state, type, IngestError.WRONG_SCOPE, "el aula es de otra escuela")
        val current = state.classrooms[roster.classroomId]
        if (current != null && roster.version < current.version) {
            return reject(state, type, IngestError.ROLLBACK, "versión ${roster.version} < ${current.version}")
        }
        if (current != null && roster.version == current.version) return accept(state, type, IngestEffect.NO_OP)

        val member = enrollment.studentId in roster.students
        // Un aula ajena que nunca fue del alumno no se guarda; una que dejó de serlo se guarda sin docentes
        // (solo la versión, para impedir volver a un padrón viejo).
        if (!member && current == null) return accept(state, type, IngestEffect.NO_OP)
        val teachers = if (member) roster.teachers.map { StoredTeacher(it.tid, it.jwk, Jwk.thumbprint(it.jwk)) } else emptyList()
        val teacherIds = teachers.map { it.tid }
        val next = state.copy(
            classrooms = state.classrooms + (roster.classroomId to StoredClassroom(roster.version, roster.iat, member, teachers)),
        )
        // Si el alumno salió del aula o el docente que abrió la sesión ya no está, esas sesiones terminan.
        val toEnd = sortedSessions(state)
            .filter { it.classroomId == roster.classroomId && (!member || it.tid !in teacherIds) }
            .map { sessionKey(it.classroomId, it.sessionId) }
        val now = Clock.read(state.clock, env, state.policy).now
        return accept(endSessions(next, toEnd, now), type, IngestEffect.CLASSROOM_UPDATED)
    }

    // ---------- declaraciones de los tutores ----------

    private fun ingestStatement(state: DeviceState, jws: ParsedJws): IngestOutcome {
        val type = jws.typ
        val roster = state.guardianRoster ?: return reject(state, type, IngestError.NO_GUARDIAN_ROSTER, "todavía no hay padrón de tutores")
        val guardian = roster.guardians.firstOrNull { it.kid == jws.kid }
            ?: return reject(state, type, IngestError.UNKNOWN_SIGNER, "la clave no es de un tutor del padrón")
        if (!verifiedBy(jws, guardian.jwk)) return reject(state, type, IngestError.BAD_SIGNATURE, "firma inválida")

        val statement: StoredStatement
        val gid: String
        val schoolId: String
        val studentId: String
        if (type == MessageType.GRANT) {
            val grant = when (val parsed = Schema.grant(jws.payload)) {
                is SchemaResult.Err -> return reject(state, type, IngestError.SCHEMA, parsed.detail)
                is SchemaResult.Ok -> parsed.value
            }
            gid = grant.gid
            schoolId = grant.schoolId
            studentId = grant.studentId
            if (gid != guardian.gid) return reject(state, type, IngestError.UNKNOWN_SIGNER, "el gid no corresponde a la clave")
            if (schoolId != state.enrollment.schoolId || studentId != state.enrollment.studentId) {
                return reject(state, type, IngestError.WRONG_SCOPE, "la declaración es de otra escuela o de otro alumno")
            }
            val policy = state.policy
            if (grant.validUntil - grant.validFrom > policy.maxGrantValidityMs) {
                return reject(state, type, IngestError.POLICY_LIMIT, "vigencia mayor a la permitida")
            }
            if (grant.windows.size > policy.maxWindowsPerGrant) return reject(state, type, IngestError.POLICY_LIMIT, "demasiadas ventanas")
            if (grant.windows.any { it.end - it.start > policy.maxWindowMs }) {
                return reject(state, type, IngestError.POLICY_LIMIT, "ventana más larga que la permitida")
            }
            statement = StoredStatement.Grant(
                seq = grant.seq,
                iat = grant.iat,
                kid = jws.kid,
                validFrom = grant.validFrom,
                validUntil = grant.validUntil,
                windows = grant.windows,
                classroomIds = grant.classroomIds,
            )
        } else {
            val revoke = when (val parsed = Schema.revoke(jws.payload)) {
                is SchemaResult.Err -> return reject(state, type, IngestError.SCHEMA, parsed.detail)
                is SchemaResult.Ok -> parsed.value
            }
            if (revoke.gid != guardian.gid) return reject(state, type, IngestError.UNKNOWN_SIGNER, "el gid no corresponde a la clave")
            if (revoke.schoolId != state.enrollment.schoolId || revoke.studentId != state.enrollment.studentId) {
                return reject(state, type, IngestError.WRONG_SCOPE, "la declaración es de otra escuela o de otro alumno")
            }
            statement = StoredStatement.Revoke(revoke.seq, revoke.iat, jws.kid)
        }

        val existing = state.statements[guardian.gid]
        if (existing != null) {
            // Una revocación solo la levanta la misma clave que la firmó.
            if (existing is StoredStatement.Revoke && existing.kid != jws.kid) {
                return reject(state, type, IngestError.REVOCATION_HELD, "hay una revocación firmada con otra clave de este tutor")
            }
            if (statement.seq < existing.seq) return reject(state, type, IngestError.STALE, "seq ${statement.seq} < ${existing.seq}")
            if (statement.seq == existing.seq) {
                // Empate: la revocación prevalece; cualquier otro empate se ignora.
                if (!(statement is StoredStatement.Revoke && existing is StoredStatement.Grant)) return accept(state, type, IngestEffect.NO_OP)
            }
        }
        if (statement.seq > (existing?.seq ?: 0L) + MAX_SEQ_STEP) {
            return reject(state, type, IngestError.POLICY_LIMIT, "salto de seq demasiado grande")
        }
        return accept(state.copy(statements = state.statements + (guardian.gid to statement)), type, IngestEffect.STATEMENT_RECORDED)
    }

    // ---------- órdenes del docente ----------

    private fun ingestCommand(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
        val type = jws.typ
        val classroomIds = state.classrooms.keys.sorted()
        if (classroomIds.isEmpty()) return reject(state, type, IngestError.NO_CLASSROOM_ROSTER, "todavía no hay padrón de aula")
        val signer = classroomIds.flatMap { state.classrooms.getValue(it).teachers }.firstOrNull { it.kid == jws.kid }
            ?: return reject(state, type, IngestError.UNKNOWN_SIGNER, "la clave no es de un docente de un aula del alumno")
        if (!verifiedBy(jws, signer.jwk)) return reject(state, type, IngestError.BAD_SIGNATURE, "firma inválida")
        val cmd = when (val parsed = Schema.command(jws.payload)) {
            is SchemaResult.Err -> return reject(state, type, IngestError.SCHEMA, parsed.detail)
            is SchemaResult.Ok -> parsed.value
        }

        val classroom = state.classrooms[cmd.classroomId] ?: return reject(state, type, IngestError.NO_CLASSROOM_ROSTER, "aula desconocida")
        val teacher = classroom.teachers.firstOrNull { it.kid == jws.kid }
        if (teacher == null || teacher.tid != cmd.tid) return reject(state, type, IngestError.UNKNOWN_SIGNER, "el docente no pertenece a esta aula")
        if (cmd.schoolId != state.enrollment.schoolId) return reject(state, type, IngestError.WRONG_SCOPE, "la orden es de otra escuela")
        if (!classroom.member) return reject(state, type, IngestError.NOT_ENROLLED_IN_CLASSROOM, "el alumno no está en esta aula")

        val policy = state.policy
        val reading = Clock.read(state.clock, env, policy)
        val now = reading.now
        val key = sessionKey(cmd.classroomId, cmd.sessionId)
        val active = state.sessions[key]
        val ended = hasTombstone(state, cmd.classroomId, cmd.sessionId)

        val lock = when (cmd) {
            is CommandPayload.Lock -> cmd
            is CommandPayload.Unlock -> {
                if (active != null) return accept(endSessions(state, listOf(key), now), type, IngestEffect.SESSION_ENDED)
                if (ended) return accept(state, type, IngestEffect.NO_OP)
                // Desbloqueo que llega antes que su bloqueo: se recuerda para que ese bloqueo no se aplique después.
                val tombstone = EndedSession(cmd.sessionId, cmd.classroomId, EndedKind.PRECANCEL, keepUntilFrom(now, policy))
                return accept(trimEnded(state.copy(ended = state.ended + tombstone)), type, IngestEffect.NO_OP)
            }
        }

        if (ended) return reject(state, type, IngestError.SESSION_ENDED, "esa sesión ya terminó")
        if (now == null) return reject(state, type, IngestError.NO_TRUSTED_TIME, "sin hora confiable no se aceptan bloqueos")
        val start = lock.nbf ?: lock.iat
        if (lock.exp - start > policy.maxSessionMs) return reject(state, type, IngestError.POLICY_LIMIT, "sesión más larga que la permitida")
        if (lock.nbf != null && lock.nbf - lock.iat > policy.maxPlanAheadMs) {
            return reject(state, type, IngestError.POLICY_LIMIT, "planificada con demasiada anticipación")
        }
        // El iat se compara con una cota SUPERIOR de la hora real; con solo la inferior no se puede saber si es futuro.
        val upper = reading.hi ?: if (reading.wallTrusted) now else null
        if (upper != null && lock.iat > upper + policy.maxClockSkewMs) return reject(state, type, IngestError.POLICY_LIMIT, "iat en el futuro")
        if (lock.exp <= now) return reject(state, type, IngestError.EXPIRED, "la orden ya venció")

        val session = StoredSession(lock.sessionId, lock.classroomId, lock.cmdId, lock.tid, lock.iat, lock.nbf, lock.exp)
        if (active != null) {
            if (active.tid != lock.tid) return reject(state, type, IngestError.WRONG_SCOPE, "la sesión la abrió otro docente")
            if (lock.iat <= active.iat) return accept(state, type, IngestEffect.NO_OP)
            return accept(state.copy(sessions = state.sessions + (key to session)), type, IngestEffect.SESSION_UPDATED)
        }
        if (state.sessions.size >= policy.maxActiveSessions) return reject(state, type, IngestError.POLICY_LIMIT, "demasiadas sesiones guardadas")
        return accept(state.copy(sessions = state.sessions + (key to session)), type, IngestEffect.SESSION_STARTED)
    }

    // ---------- hora ----------

    private fun ingestTime(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
        val type = jws.typ
        val enrollment = state.enrollment
        if (jws.kid != enrollment.timeKid) return reject(state, type, IngestError.UNKNOWN_SIGNER, "la hora la firma la autoridad de tiempo")
        if (!verifiedBy(jws, enrollment.timeKey)) return reject(state, type, IngestError.BAD_SIGNATURE, "firma inválida")
        val payload = when (val parsed = Schema.time(jws.payload)) {
            is SchemaResult.Err -> return reject(state, type, IngestError.SCHEMA, parsed.detail)
            is SchemaResult.Ok -> parsed.value
        }
        return accept(state.copy(clock = Clock.applyTimeAttestation(state.clock, env, payload, state.policy)), type, IngestEffect.TIME_ANCHORED)
    }

    // ---------- decisión ----------

    private val REASON_PRIORITY = listOf(
        DecisionReason.REVOKED_BY_GUARDIAN,
        DecisionReason.NO_GUARDIAN_ROSTER,
        DecisionReason.NO_AUTHORIZATION,
        DecisionReason.OUTSIDE_AUTHORIZED_WINDOW,
        DecisionReason.SESSION_PENDING,
        DecisionReason.SESSION_EXPIRED,
    )

    /** Autorización por aula, calculada una sola vez por llamada. */
    private fun authCache(state: DeviceState): (String) -> AuthorizationResult {
        val cache = HashMap<String, AuthorizationResult>()
        return { classroomId -> cache.getOrPut(classroomId) { Authorization.authorizedIntervals(state, classroomId) } }
    }

    /** Tramos [inicio, fin) en que una sesión bloquearía, desde `from`. */
    private fun sessionSegments(session: StoredSession, intervals: List<Interval>, from: Long): List<Interval> =
        Intervals.clip(intervals, max(from, session.nbf ?: session.iat), session.exp)

    fun decide(state: DeviceState, env: Env): Decision {
        assertEnv(env)
        val clock = Clock.advance(state.clock, env, state.policy)
        val reading = Clock.read(clock, env, state.policy)
        val now = reading.now
            ?: return Decision(false, DecisionReason.NO_TRUSTED_TIME, null, emptyList(), null, reading)
        val auth = authCache(state.copy(clock = clock))
        val locks = ArrayList<ActiveLock>()
        val reasons = HashSet<DecisionReason>()
        val segments = ArrayList<Interval>()

        for (session in sortedSessions(state)) {
            val classroom = state.classrooms[session.classroomId]
            if (classroom == null || !classroom.member) continue
            if (now >= session.exp) {
                reasons.add(DecisionReason.SESSION_EXPIRED)
                continue
            }
            val authorization = auth(session.classroomId)
            if (authorization is AuthorizationResult.Denied) {
                reasons.add(authorization.reason)
                continue
            }
            val intervals = (authorization as AuthorizationResult.Ok).intervals
            segments.addAll(sessionSegments(session, intervals, now))
            val start = session.nbf ?: session.iat
            if (now < start) {
                reasons.add(DecisionReason.SESSION_PENDING)
                continue
            }
            val interval = Intervals.containing(intervals, now)
            if (interval == null) {
                reasons.add(DecisionReason.OUTSIDE_AUTHORIZED_WINDOW)
                continue
            }
            locks.add(ActiveLock(session.classroomId, session.sessionId, min(session.exp, interval.end)))
        }

        // El bloqueo dura lo que dure el tramo continuo (posiblemente de varias sesiones) que contiene a "ahora".
        val merged = Intervals.normalize(segments)
        val current = Intervals.containing(merged, now)
        val locked = locks.isNotEmpty()
        val lockedUntil = if (locked && current != null) current.end else null
        val nextStart = merged.firstOrNull { it.start > now }?.start
        return Decision(
            locked = locked,
            reason = if (locked) DecisionReason.LOCKED else REASON_PRIORITY.firstOrNull { it in reasons } ?: DecisionReason.NO_SESSION,
            lockedUntil = lockedUntil,
            locks = locks,
            nextChangeAt = if (locked) lockedUntil else nextStart,
            clock = reading,
        )
    }

    /** Bloqueos previstos en [ahora, ahora + horizonte), por sesión: sirve para alarmas Android y horarios iOS. */
    fun plan(state: DeviceState, env: Env, horizonMs: Long): List<PlannedLock> {
        assertEnv(env)
        require(horizonMs > 0 && horizonMs <= CanonicalJson.MAX_SAFE_INTEGER) { "horizonte inválido" }
        val clock = Clock.advance(state.clock, env, state.policy)
        val now = Clock.read(clock, env, state.policy).now ?: return emptyList()
        val auth = authCache(state.copy(clock = clock))
        val out = ArrayList<PlannedLock>()
        for (session in sortedSessions(state)) {
            val classroom = state.classrooms[session.classroomId]
            if (classroom == null || !classroom.member) continue
            val authorization = auth(session.classroomId) as? AuthorizationResult.Ok ?: continue
            for (seg in Intervals.clip(sessionSegments(session, authorization.intervals, now), now, now + horizonMs)) {
                out.add(PlannedLock(session.classroomId, session.sessionId, seg.start, seg.end))
            }
        }
        return out.sortedWith(compareBy<PlannedLock> { it.start }.thenBy { it.classroomId }.thenBy { it.sessionId })
    }
}
