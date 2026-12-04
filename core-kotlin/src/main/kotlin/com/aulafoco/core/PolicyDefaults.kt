// Política por defecto y validación de ajustes (equivale a core/src/policy.ts). Se fija en el
// enrolamiento y no puede cambiarse con mensajes de red. Las cotas garantizan el kill-switch: ningún
// bloqueo dura más que maxSessionMs ni que la ventana del tutor.

package com.aulafoco.core

object PolicyDefaults {
    private const val SECOND = 1_000L
    private const val HOUR = 3_600_000L
    private const val DAY = 24 * HOUR

    val DEFAULT = Policy(
        clockDriftPpm = 200,
        wallToleranceMs = 5 * SECOND,
        wallJumpToleranceMs = 5 * SECOND,
        trustWallAfterReboot = false,
        staleEnvToleranceMs = 60 * SECOND,
        maxBootCreditMs = 10 * 60 * SECOND,
        maxSyncRttMs = 10 * SECOND,
        maxClockSkewMs = 5 * 60 * SECOND,
        maxWindowMs = 10 * HOUR,
        maxWindowsPerGrant = 64,
        maxGrantValidityMs = 8 * DAY,
        maxSessionMs = 6 * HOUR,
        maxPlanAheadMs = 7 * DAY,
        maxActiveSessions = 256,
        maxEndedSessions = 2_048,
        maxTokenLength = 65_536,
    )

    private val LIMITS: Map<String, LongRange?> = linkedMapOf(
        "clockDriftPpm" to 0L..10_000L,
        "wallToleranceMs" to 0L..HOUR,
        "wallJumpToleranceMs" to 0L..HOUR,
        "trustWallAfterReboot" to null,
        "staleEnvToleranceMs" to 0L..HOUR,
        "maxBootCreditMs" to 0L..DAY,
        "maxSyncRttMs" to 1L..5 * 60 * SECOND,
        "maxClockSkewMs" to 0L..HOUR,
        "maxWindowMs" to 1L..DAY,
        "maxWindowsPerGrant" to 1L..256L,
        "maxGrantValidityMs" to 1L..31 * DAY,
        "maxSessionMs" to 1L..DAY,
        "maxPlanAheadMs" to 0L..31 * DAY,
        "maxActiveSessions" to 1L..1_024L,
        "maxEndedSessions" to 1L..16_384L,
        "maxTokenLength" to 1_024L..1_048_576L,
    )

    /** Combina la política por defecto con ajustes (como en el JSON de los vectores) y valida rangos. */
    fun resolve(overrides: Map<String, Json> = emptyMap()): Policy {
        for (key in overrides.keys) require(key in LIMITS) { "política: clave desconocida $key" }
        fun num(key: String, default: Long): Long {
            val value = overrides[key] ?: return default
            require(value is Json.Num) { "política: $key debe ser entero" }
            val range = LIMITS.getValue(key)!!
            require(value.value in range) { "política: $key fuera de rango [${range.first}, ${range.last}]" }
            return value.value
        }
        val trust = overrides["trustWallAfterReboot"]?.let {
            require(it is Json.Bool) { "política: trustWallAfterReboot debe ser booleano" }
            it.value
        } ?: DEFAULT.trustWallAfterReboot
        val d = DEFAULT
        return Policy(
            clockDriftPpm = num("clockDriftPpm", d.clockDriftPpm),
            wallToleranceMs = num("wallToleranceMs", d.wallToleranceMs),
            wallJumpToleranceMs = num("wallJumpToleranceMs", d.wallJumpToleranceMs),
            trustWallAfterReboot = trust,
            staleEnvToleranceMs = num("staleEnvToleranceMs", d.staleEnvToleranceMs),
            maxBootCreditMs = num("maxBootCreditMs", d.maxBootCreditMs),
            maxSyncRttMs = num("maxSyncRttMs", d.maxSyncRttMs),
            maxClockSkewMs = num("maxClockSkewMs", d.maxClockSkewMs),
            maxWindowMs = num("maxWindowMs", d.maxWindowMs),
            maxWindowsPerGrant = num("maxWindowsPerGrant", d.maxWindowsPerGrant),
            maxGrantValidityMs = num("maxGrantValidityMs", d.maxGrantValidityMs),
            maxSessionMs = num("maxSessionMs", d.maxSessionMs),
            maxPlanAheadMs = num("maxPlanAheadMs", d.maxPlanAheadMs),
            maxActiveSessions = num("maxActiveSessions", d.maxActiveSessions),
            maxEndedSessions = num("maxEndedSessions", d.maxEndedSessions),
            maxTokenLength = num("maxTokenLength", d.maxTokenLength),
        )
    }
}
