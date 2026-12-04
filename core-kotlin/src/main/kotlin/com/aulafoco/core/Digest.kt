// Resumen normativo del estado persistido (equivale a core/src/digest.ts). Los vectores guardan, en
// cada paso, el SHA-256 de su forma canónica: este puerto debe llegar al mismo valor, lo que obliga a
// que el reloj, los padrones, las declaraciones, las sesiones y el registro de finalizadas evolucionen
// igual que en la referencia (no solo la decisión final).

package com.aulafoco.core

import java.security.MessageDigest

object Digest {
    private fun str(s: String?): Json = if (s == null) Json.Null else Json.Str(s)

    private fun num(n: Long?): Json = if (n == null) Json.Null else Json.Num(n)

    private fun obj(vararg pairs: Pair<String, Json>): Json = Json.Obj(mapOf(*pairs))

    fun stateDigest(state: DeviceState): Json {
        val c = state.clock
        val roster = state.guardianRoster
        return obj(
            "clock" to obj(
                "bootId" to str(c.bootId),
                "lo" to (c.lo?.let { obj("t" to Json.Num(it.t), "mono" to Json.Num(it.mono), "source" to Json.Str(it.source.wire)) } ?: Json.Null),
                "hi" to (c.hi?.let { obj("t" to Json.Num(it.t), "mono" to Json.Num(it.mono)) } ?: Json.Null),
                "wallRef" to (c.wallRef?.let { obj("wall" to Json.Num(it.wall), "mono" to Json.Num(it.mono)) } ?: Json.Null),
                "wallStatus" to Json.Str(c.wallStatus.wire),
                "wallVerifiedBootId" to str(c.wallVerifiedBootId),
                "lastSeen" to (
                    c.lastSeen?.let {
                        obj("bootId" to Json.Str(it.bootId), "mono" to Json.Num(it.mono), "wall" to Json.Num(it.wall), "lo" to num(it.lo))
                    } ?: Json.Null
                    ),
                "pendingSync" to (
                    c.pendingSync?.let { obj("nonce" to Json.Str(it.nonce), "bootId" to Json.Str(it.bootId), "mono" to Json.Num(it.mono)) }
                        ?: Json.Null
                    ),
            ),
            "guardianRoster" to (
                roster?.let { r ->
                    obj(
                        "version" to Json.Num(r.version),
                        "grantPolicy" to Json.Str(r.grantPolicy.wire),
                        "guardians" to Json.Arr(
                            r.guardians.map { obj("gid" to Json.Str(it.gid), "kid" to Json.Str(it.kid), "status" to Json.Str(it.status.wire)) },
                        ),
                    )
                } ?: Json.Null
                ),
            "classrooms" to Json.Arr(
                state.classrooms.keys.sorted().map { id ->
                    val room = state.classrooms.getValue(id)
                    obj(
                        "classroomId" to Json.Str(id),
                        "version" to Json.Num(room.version),
                        "member" to Json.Bool(room.member),
                        "teachers" to Json.Arr(room.teachers.map { obj("tid" to Json.Str(it.tid), "kid" to Json.Str(it.kid)) }),
                    )
                },
            ),
            "statements" to Json.Arr(
                state.statements.keys.sorted().map { gid ->
                    when (val s = state.statements.getValue(gid)) {
                        is StoredStatement.Revoke -> obj(
                            "gid" to Json.Str(gid),
                            "kind" to Json.Str("revoke"),
                            "seq" to Json.Num(s.seq),
                            "kid" to Json.Str(s.kid),
                        )
                        is StoredStatement.Grant -> obj(
                            "gid" to Json.Str(gid),
                            "kind" to Json.Str("grant"),
                            "seq" to Json.Num(s.seq),
                            "kid" to Json.Str(s.kid),
                            "validFrom" to Json.Num(s.validFrom),
                            "validUntil" to Json.Num(s.validUntil),
                            "windows" to Json.Arr(s.windows.map { Json.Arr(listOf(Json.Num(it.start), Json.Num(it.end))) }),
                            "classroomIds" to (s.classroomIds?.let { ids -> Json.Arr(ids.map { Json.Str(it) }) } ?: Json.Null),
                        )
                    }
                },
            ),
            "sessions" to Json.Arr(
                state.sessions.keys.sorted().map { key ->
                    val s = state.sessions.getValue(key)
                    obj(
                        "classroomId" to Json.Str(s.classroomId),
                        "sessionId" to Json.Str(s.sessionId),
                        "tid" to Json.Str(s.tid),
                        "iat" to Json.Num(s.iat),
                        "nbf" to num(s.nbf),
                        "exp" to Json.Num(s.exp),
                    )
                },
            ),
            "ended" to Json.Arr(
                state.ended.map {
                    obj(
                        "classroomId" to Json.Str(it.classroomId),
                        "sessionId" to Json.Str(it.sessionId),
                        "kind" to Json.Str(it.kind.wire),
                        "keepUntil" to num(it.keepUntil),
                    )
                },
            ),
        )
    }

    /** SHA-256 (base64url) del resumen en JSON canónico. */
    fun stateDigestHash(state: DeviceState): String =
        Base64Url.encode(MessageDigest.getInstance("SHA-256").digest(CanonicalJson.canonicalBytes(stateDigest(state))))
}
