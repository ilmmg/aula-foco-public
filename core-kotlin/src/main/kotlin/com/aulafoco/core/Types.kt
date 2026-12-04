// Tipos compartidos del núcleo (equivale a core/src/types.ts). Todo instante es milisegundos epoch
// UTC en Long; todos los valores del protocolo están por debajo de 2⁵³, donde Long y el double de
// JavaScript coinciden.

package com.aulafoco.core

/** Clave pública EC P-256 (kty "EC", crv "P-256" implícitos). x e y en base64url de 32 bytes. */
data class EcPublicJwk(val x: String, val y: String)

enum class MessageType(val wire: String) {
    GUARDIANS("af-guardians+jws"),
    CLASSROOM("af-classroom+jws"),
    GRANT("af-grant+jws"),
    REVOKE("af-revoke+jws"),
    CMD("af-cmd+jws"),
    TIME("af-time+jws");

    companion object {
        fun fromWire(value: String): MessageType? = entries.firstOrNull { it.wire == value }
    }
}

/** Intervalo semiabierto [start, end). */
data class Interval(val start: Long, val end: Long)

data class Policy(
    /** Deriva máxima admitida del reloj monotónico, en partes por millón. */
    val clockDriftPpm: Long,
    val wallToleranceMs: Long,
    val wallJumpToleranceMs: Long,
    val trustWallAfterReboot: Boolean,
    val staleEnvToleranceMs: Long,
    val maxBootCreditMs: Long,
    val maxSyncRttMs: Long,
    val maxClockSkewMs: Long,
    val maxWindowMs: Long,
    val maxWindowsPerGrant: Long,
    val maxGrantValidityMs: Long,
    val maxSessionMs: Long,
    val maxPlanAheadMs: Long,
    val maxActiveSessions: Long,
    val maxEndedSessions: Long,
    val maxTokenLength: Long,
)

/** Lecturas de la plataforma en el instante de la llamada. */
data class Env(
    /** ms desde el arranque, incluye suspensión (Android elapsedRealtime). */
    val monoMs: Long,
    /** Identifica el arranque actual (Android Settings.Global.BOOT_COUNT). */
    val bootId: String,
    /** Reloj del sistema, manipulable por el alumno. */
    val wallMs: Long,
    /** Hora automática activa; null si se desconoce. */
    val autoTime: Boolean?,
)

// ---------- Cargas útiles firmadas (versión 1) ----------

enum class GuardianStatus(val wire: String) { ACTIVE("active"), SUSPENDED("suspended") }

enum class GrantPolicy(val wire: String) { ANY("any"), ALL("all") }

data class GuardianEntry(val gid: String, val jwk: EcPublicJwk, val status: GuardianStatus)

data class GuardianRosterPayload(
    val schoolId: String,
    val studentId: String,
    val version: Long,
    val iat: Long,
    val grantPolicy: GrantPolicy,
    val guardians: List<GuardianEntry>,
)

data class TeacherEntry(val tid: String, val jwk: EcPublicJwk)

data class ClassroomRosterPayload(
    val schoolId: String,
    val classroomId: String,
    val version: Long,
    val iat: Long,
    val teachers: List<TeacherEntry>,
    val students: List<String>,
)

data class GrantPayload(
    val gid: String,
    val schoolId: String,
    val studentId: String,
    val seq: Long,
    val iat: Long,
    val validFrom: Long,
    val validUntil: Long,
    val windows: List<Interval>,
    val classroomIds: List<String>?,
)

data class RevokePayload(
    val gid: String,
    val schoolId: String,
    val studentId: String,
    val seq: Long,
    val iat: Long,
)

sealed interface CommandPayload {
    val cmdId: String
    val schoolId: String
    val classroomId: String
    val tid: String
    val sessionId: String
    val iat: Long

    data class Lock(
        override val cmdId: String,
        override val schoolId: String,
        override val classroomId: String,
        override val tid: String,
        override val sessionId: String,
        override val iat: Long,
        val exp: Long,
        val nbf: Long?,
    ) : CommandPayload

    data class Unlock(
        override val cmdId: String,
        override val schoolId: String,
        override val classroomId: String,
        override val tid: String,
        override val sessionId: String,
        override val iat: Long,
    ) : CommandPayload
}

data class TimePayload(val t: Long, val nonce: String?)

// ---------- Estado persistido en el dispositivo del alumno ----------

data class Enrollment(
    val deviceId: String,
    val studentId: String,
    val schoolId: String,
    /** Clave pública de la escuela, fijada en el enrolamiento presencial. */
    val schoolKey: EcPublicJwk,
    /** Clave pública de la autoridad de tiempo, fijada en el enrolamiento. */
    val timeKey: EcPublicJwk,
)

data class StoredEnrollment(
    val deviceId: String,
    val studentId: String,
    val schoolId: String,
    val schoolKey: EcPublicJwk,
    val timeKey: EcPublicJwk,
    val schoolKid: String,
    val timeKid: String,
)

/** Hora confiable `t` (ms epoch) en el instante monotónico `mono`. */
data class Anchor(val t: Long, val mono: Long)

enum class LoSource(val wire: String) { SERVER("server"), CARRIED("carried") }

data class LoAnchor(val t: Long, val mono: Long, val source: LoSource)

enum class WallStatus(val wire: String) { UNVERIFIED("unverified"), VERIFIED("verified"), TAMPERED("tampered") }

data class WallRef(val wall: Long, val mono: Long)

data class LastSeen(val bootId: String, val mono: Long, val wall: Long, val lo: Long?)

data class PendingSync(val nonce: String, val bootId: String, val mono: Long)

data class ClockState(
    val bootId: String?,
    val lo: LoAnchor?,
    val hi: Anchor?,
    val wallRef: WallRef?,
    val wallStatus: WallStatus,
    /** Arranque en el que una sincronización precisa verificó el reloj del sistema. */
    val wallVerifiedBootId: String?,
    val lastSeen: LastSeen?,
    val pendingSync: PendingSync?,
)

data class StoredGuardian(val gid: String, val jwk: EcPublicJwk, val kid: String, val status: GuardianStatus)

data class StoredGuardianRoster(
    val version: Long,
    val iat: Long,
    val grantPolicy: GrantPolicy,
    val guardians: List<StoredGuardian>,
)

data class StoredTeacher(val tid: String, val jwk: EcPublicJwk, val kid: String)

data class StoredClassroom(val version: Long, val iat: Long, val member: Boolean, val teachers: List<StoredTeacher>)

sealed interface StoredStatement {
    val seq: Long
    val iat: Long
    val kid: String

    data class Grant(
        override val seq: Long,
        override val iat: Long,
        override val kid: String,
        val validFrom: Long,
        val validUntil: Long,
        val windows: List<Interval>,
        val classroomIds: List<String>?,
    ) : StoredStatement

    data class Revoke(override val seq: Long, override val iat: Long, override val kid: String) : StoredStatement
}

data class StoredSession(
    val sessionId: String,
    val classroomId: String,
    val cmdId: String,
    val tid: String,
    val iat: Long,
    val nbf: Long?,
    val exp: Long,
)

enum class EndedKind(val wire: String) {
    /** La sesión existió y terminó. */
    ENDED("ended"),

    /** Llegó el desbloqueo antes que el bloqueo. */
    PRECANCEL("precancel"),
}

data class EndedSession(
    val sessionId: String,
    val classroomId: String,
    val kind: EndedKind,
    /** Hasta cuándo recordarla (hora confiable); null si no había hora confiable. */
    val keepUntil: Long?,
)

data class DeviceState(
    val enrollment: StoredEnrollment,
    val policy: Policy,
    val clock: ClockState,
    val guardianRoster: StoredGuardianRoster?,
    val classrooms: Map<String, StoredClassroom>,
    val statements: Map<String, StoredStatement>,
    /** Sesiones de bloqueo vigentes o planificadas, por clave "classroomId/sessionId". */
    val sessions: Map<String, StoredSession>,
    val ended: List<EndedSession>,
) {
    val v: Int get() = 1
}

// ---------- Resultados ----------

/** Los nombres coinciden con los códigos del protocolo. */
enum class IngestError {
    TOO_LARGE, MALFORMED, NON_CANONICAL, UNSUPPORTED_ALG, UNKNOWN_TYPE, SCHEMA, UNKNOWN_SIGNER, BAD_SIGNATURE,
    WRONG_SCOPE, ROLLBACK, STALE, REVOCATION_HELD, NO_GUARDIAN_ROSTER, NO_CLASSROOM_ROSTER, NOT_ENROLLED_IN_CLASSROOM,
    POLICY_LIMIT, EXPIRED, SESSION_ENDED, NO_TRUSTED_TIME,
}

enum class IngestEffect(val wire: String) {
    ROSTER_UPDATED("roster-updated"),
    CLASSROOM_UPDATED("classroom-updated"),
    STATEMENT_RECORDED("statement-recorded"),
    TIME_ANCHORED("time-anchored"),
    SESSION_STARTED("session-started"),
    SESSION_UPDATED("session-updated"),
    SESSION_ENDED("session-ended"),
    NO_OP("no-op"),
}

sealed interface IngestResult {
    val type: MessageType?

    data class Accepted(override val type: MessageType, val effect: IngestEffect) : IngestResult

    data class Rejected(override val type: MessageType?, val error: IngestError, val detail: String) : IngestResult
}

data class IngestOutcome(val state: DeviceState, val result: IngestResult)

enum class TimeQuality(val wire: String) {
    SYNCED("synced"),
    LOWER_BOUND("lower-bound"),
    WALL_CORROBORATED("wall-corroborated"),
    DEGRADED("degraded"),
    NONE("none"),
}

data class ClockReading(
    /** Mejor estimación de la hora real; nunca adelantada respecto de lo verificable. */
    val now: Long?,
    val lo: Long?,
    val hi: Long?,
    val quality: TimeQuality,
    val wallTrusted: Boolean,
    val wallTampered: Boolean,
)

/** Los nombres coinciden con los motivos del protocolo. */
enum class DecisionReason {
    LOCKED, NO_TRUSTED_TIME, NO_SESSION, SESSION_PENDING, SESSION_EXPIRED, NO_GUARDIAN_ROSTER, NO_AUTHORIZATION,
    REVOKED_BY_GUARDIAN, OUTSIDE_AUTHORIZED_WINDOW,
}

data class ActiveLock(val classroomId: String, val sessionId: String, val until: Long)

data class Decision(
    val locked: Boolean,
    val reason: DecisionReason,
    /** Hora (en la escala confiable) en que termina el bloqueo; null si no hay bloqueo. */
    val lockedUntil: Long?,
    val locks: List<ActiveLock>,
    /** Próximo instante en que la decisión puede cambiar sin recibir mensajes nuevos. */
    val nextChangeAt: Long?,
    val clock: ClockReading,
)

data class PlannedLock(val classroomId: String, val sessionId: String, val start: Long, val end: Long)
