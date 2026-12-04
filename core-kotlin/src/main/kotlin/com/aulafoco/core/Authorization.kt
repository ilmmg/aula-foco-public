// Autorización de los tutores, la "llave 1" (equivale a core/src/authorization.ts).
//
// Para cada tutor activo del padrón vale su ÚLTIMA declaración (mayor seq): autorización o revocación.
// Se consideran las declaraciones guardadas bajo su gid y también las firmadas con su clave actual
// bajo otro gid (si la escuela le cambia la etiqueta, su oposición no se pierde).
//  - Si algún tutor activo revocó, no hay bloqueo (la oposición prevalece, CCyC art. 641).
//  - Política "any": basta un tutor; ventanas = unión.  "all": todos deben autorizar; ventanas = intersección.

package com.aulafoco.core

sealed interface AuthorizationResult {
    data class Ok(val intervals: List<Interval>) : AuthorizationResult

    data class Denied(val reason: DecisionReason) : AuthorizationResult
}

object Authorization {
    /**
     * Última declaración que aplica a un tutor: mayor seq; en empate gana la revocación y luego la
     * guardada bajo su propio gid. Una autorización firmada con otra clave no cuenta.
     */
    fun effectiveStatement(state: DeviceState, guardian: StoredGuardian): StoredStatement? {
        var best: StoredStatement? = null
        var bestOwn = false
        for (gid in state.statements.keys.sorted()) {
            val statement = state.statements.getValue(gid)
            val own = gid == guardian.gid
            if (!own && statement.kid != guardian.kid) continue
            val b = best
            if (b == null) {
                best = statement
                bestOwn = own
                continue
            }
            val better = statement.seq > b.seq ||
                (statement.seq == b.seq && statement is StoredStatement.Revoke && b is StoredStatement.Grant) ||
                (statement.seq == b.seq && statement::class == b::class && own && !bestOwn)
            if (better) {
                best = statement
                bestOwn = own
            }
        }
        val chosen = best ?: return null
        if (chosen is StoredStatement.Revoke) return chosen
        return if (chosen.kid == guardian.kid) chosen else null
    }

    fun authorizedIntervals(state: DeviceState, classroomId: String): AuthorizationResult {
        val roster = state.guardianRoster ?: return AuthorizationResult.Denied(DecisionReason.NO_GUARDIAN_ROSTER)
        val active = roster.guardians.filter { it.status == GuardianStatus.ACTIVE }
        if (active.isEmpty()) return AuthorizationResult.Denied(DecisionReason.NO_AUTHORIZATION)

        val statements = active.map { effectiveStatement(state, it) }
        if (statements.any { it is StoredStatement.Revoke }) return AuthorizationResult.Denied(DecisionReason.REVOKED_BY_GUARDIAN)

        val perGuardian = statements.map { s ->
            if (s !is StoredStatement.Grant) null
            else if (s.classroomIds != null && classroomId !in s.classroomIds) null
            else Intervals.normalize(s.windows)
        }

        if (roster.grantPolicy == GrantPolicy.ALL) {
            if (perGuardian.any { it == null }) return AuthorizationResult.Denied(DecisionReason.NO_AUTHORIZATION)
            return AuthorizationResult.Ok(Intervals.intersectAll(perGuardian.map { it!! }))
        }
        val granted = perGuardian.filterNotNull()
        if (granted.isEmpty()) return AuthorizationResult.Denied(DecisionReason.NO_AUTHORIZATION)
        return AuthorizationResult.Ok(Intervals.unionAll(granted))
    }
}
