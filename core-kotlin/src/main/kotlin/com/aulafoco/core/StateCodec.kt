// Serialización del estado del dispositivo para persistirlo (EngineStore en Android). Usa el JSON
// canónico del núcleo: el mismo estado produce siempre los mismos bytes. Decodificar es estricto:
// un archivo alterado o truncado se rechaza en lugar de reconstruir un estado a medias.

package com.aulafoco.core

object StateCodec {
    const val VERSION = 1L

    class DecodeException(message: String) : RuntimeException(message)

    private fun fail(what: String): Nothing = throw DecodeException("estado inválido: $what")

    // ---------- codificar ----------

    private fun s(v: String) = Json.Str(v)
    private fun n(v: Long) = Json.Num(v)
    private fun ns(v: String?) = if (v == null) Json.Null else Json.Str(v)
    private fun nn(v: Long?) = if (v == null) Json.Null else Json.Num(v)
    private fun o(vararg pairs: Pair<String, Json>) = Json.Obj(mapOf(*pairs))
    private fun jwk(k: EcPublicJwk) = o("x" to s(k.x), "y" to s(k.y))
    private fun intervals(list: List<Interval>) = Json.Arr(list.map { Json.Arr(listOf(n(it.start), n(it.end))) })

    fun encode(state: DeviceState): Json {
        val e = state.enrollment
        val p = state.policy
        val c = state.clock
        return o(
            "v" to n(VERSION),
            "enrollment" to o(
                "deviceId" to s(e.deviceId), "studentId" to s(e.studentId), "schoolId" to s(e.schoolId),
                "schoolKey" to jwk(e.schoolKey), "timeKey" to jwk(e.timeKey),
            ),
            "policy" to o(
                "clockDriftPpm" to n(p.clockDriftPpm), "wallToleranceMs" to n(p.wallToleranceMs),
                "wallJumpToleranceMs" to n(p.wallJumpToleranceMs), "trustWallAfterReboot" to Json.Bool(p.trustWallAfterReboot),
                "staleEnvToleranceMs" to n(p.staleEnvToleranceMs), "maxBootCreditMs" to n(p.maxBootCreditMs),
                "maxSyncRttMs" to n(p.maxSyncRttMs), "maxClockSkewMs" to n(p.maxClockSkewMs), "maxWindowMs" to n(p.maxWindowMs),
                "maxWindowsPerGrant" to n(p.maxWindowsPerGrant), "maxGrantValidityMs" to n(p.maxGrantValidityMs),
                "maxSessionMs" to n(p.maxSessionMs), "maxPlanAheadMs" to n(p.maxPlanAheadMs),
                "maxActiveSessions" to n(p.maxActiveSessions), "maxEndedSessions" to n(p.maxEndedSessions),
                "maxTokenLength" to n(p.maxTokenLength),
            ),
            "clock" to o(
                "bootId" to ns(c.bootId),
                "lo" to (c.lo?.let { o("t" to n(it.t), "mono" to n(it.mono), "source" to s(it.source.wire)) } ?: Json.Null),
                "hi" to (c.hi?.let { o("t" to n(it.t), "mono" to n(it.mono)) } ?: Json.Null),
                "wallRef" to (c.wallRef?.let { o("wall" to n(it.wall), "mono" to n(it.mono)) } ?: Json.Null),
                "wallStatus" to s(c.wallStatus.wire),
                "wallVerifiedBootId" to ns(c.wallVerifiedBootId),
                "lastSeen" to (c.lastSeen?.let { o("bootId" to s(it.bootId), "mono" to n(it.mono), "wall" to n(it.wall), "lo" to nn(it.lo)) } ?: Json.Null),
                "pendingSync" to (c.pendingSync?.let { o("nonce" to s(it.nonce), "bootId" to s(it.bootId), "mono" to n(it.mono)) } ?: Json.Null),
            ),
            "guardianRoster" to (
                state.guardianRoster?.let { r ->
                    o(
                        "version" to n(r.version), "iat" to n(r.iat), "grantPolicy" to s(r.grantPolicy.wire),
                        "guardians" to Json.Arr(r.guardians.map { o("gid" to s(it.gid), "jwk" to jwk(it.jwk), "kid" to s(it.kid), "status" to s(it.status.wire)) }),
                    )
                } ?: Json.Null
                ),
            "classrooms" to Json.Obj(
                state.classrooms.mapValues { (_, r) ->
                    o(
                        "version" to n(r.version), "iat" to n(r.iat), "member" to Json.Bool(r.member),
                        "teachers" to Json.Arr(r.teachers.map { o("tid" to s(it.tid), "jwk" to jwk(it.jwk), "kid" to s(it.kid)) }),
                    )
                },
            ),
            "statements" to Json.Obj(
                state.statements.mapValues { (_, st) ->
                    when (st) {
                        is StoredStatement.Revoke -> o("kind" to s("revoke"), "seq" to n(st.seq), "iat" to n(st.iat), "kid" to s(st.kid))
                        is StoredStatement.Grant -> o(
                            "kind" to s("grant"), "seq" to n(st.seq), "iat" to n(st.iat), "kid" to s(st.kid),
                            "validFrom" to n(st.validFrom), "validUntil" to n(st.validUntil), "windows" to intervals(st.windows),
                            "classroomIds" to (st.classroomIds?.let { ids -> Json.Arr(ids.map { s(it) }) } ?: Json.Null),
                        )
                    }
                },
            ),
            "sessions" to Json.Obj(
                state.sessions.mapValues { (_, x) ->
                    o(
                        "sessionId" to s(x.sessionId), "classroomId" to s(x.classroomId), "cmdId" to s(x.cmdId), "tid" to s(x.tid),
                        "iat" to n(x.iat), "nbf" to nn(x.nbf), "exp" to n(x.exp),
                    )
                },
            ),
            "ended" to Json.Arr(
                state.ended.map {
                    o("sessionId" to s(it.sessionId), "classroomId" to s(it.classroomId), "kind" to s(it.kind.wire), "keepUntil" to nn(it.keepUntil))
                },
            ),
        )
    }

    fun encodeBytes(state: DeviceState): ByteArray = CanonicalJson.canonicalBytes(encode(state))

    // ---------- decodificar ----------

    private fun Json?.obj(what: String) = (this as? Json.Obj)?.fields ?: fail(what)
    private fun Json?.arr(what: String) = (this as? Json.Arr)?.items ?: fail(what)
    private fun Json?.str(what: String) = (this as? Json.Str)?.value ?: fail(what)
    private fun Json?.num(what: String) = (this as? Json.Num)?.value ?: fail(what)
    private fun Json?.bool(what: String) = (this as? Json.Bool)?.value ?: fail(what)
    private fun Json?.strOrNull(what: String) = if (this == Json.Null) null else str(what)
    private fun Json?.numOrNull(what: String) = if (this == Json.Null) null else num(what)

    private fun <E : Enum<E>> wire(values: Array<E>, value: String, wireOf: (E) -> String, what: String): E =
        values.firstOrNull { wireOf(it) == value } ?: fail(what)

    private fun key(v: Json?, what: String): EcPublicJwk {
        val f = v.obj(what)
        val k = EcPublicJwk(f["x"].str(what), f["y"].str(what))
        if (!Jwk.isValidPoint(k)) fail(what)
        return k
    }

    private fun intervalList(v: Json?, what: String) = v.arr(what).map {
        val pair = it.arr(what)
        if (pair.size != 2) fail(what)
        Interval(pair[0].num(what), pair[1].num(what))
    }

    fun decode(json: Json): DeviceState {
        val root = json.obj("raíz")
        if (root["v"].num("v") != VERSION) fail("versión")
        val e = root["enrollment"].obj("enrollment")
        val schoolKey = key(e["schoolKey"], "schoolKey")
        val timeKey = key(e["timeKey"], "timeKey")
        val p = root["policy"].obj("policy")
        fun pn(k: String) = p[k].num("policy.$k")
        val c = root["clock"].obj("clock")
        return DeviceState(
            enrollment = StoredEnrollment(
                deviceId = e["deviceId"].str("deviceId"), studentId = e["studentId"].str("studentId"), schoolId = e["schoolId"].str("schoolId"),
                schoolKey = schoolKey, timeKey = timeKey, schoolKid = Jwk.thumbprint(schoolKey), timeKid = Jwk.thumbprint(timeKey),
            ),
            policy = Policy(
                clockDriftPpm = pn("clockDriftPpm"), wallToleranceMs = pn("wallToleranceMs"), wallJumpToleranceMs = pn("wallJumpToleranceMs"),
                trustWallAfterReboot = p["trustWallAfterReboot"].bool("policy.trustWallAfterReboot"),
                staleEnvToleranceMs = pn("staleEnvToleranceMs"), maxBootCreditMs = pn("maxBootCreditMs"), maxSyncRttMs = pn("maxSyncRttMs"),
                maxClockSkewMs = pn("maxClockSkewMs"), maxWindowMs = pn("maxWindowMs"), maxWindowsPerGrant = pn("maxWindowsPerGrant"),
                maxGrantValidityMs = pn("maxGrantValidityMs"), maxSessionMs = pn("maxSessionMs"), maxPlanAheadMs = pn("maxPlanAheadMs"),
                maxActiveSessions = pn("maxActiveSessions"), maxEndedSessions = pn("maxEndedSessions"), maxTokenLength = pn("maxTokenLength"),
            ),
            clock = ClockState(
                bootId = c["bootId"].strOrNull("clock.bootId"),
                lo = if (c["lo"] == Json.Null) null else c["lo"].obj("lo").let {
                    LoAnchor(it["t"].num("lo.t"), it["mono"].num("lo.mono"), wire(LoSource.entries.toTypedArray(), it["source"].str("lo.source"), { s -> s.wire }, "lo.source"))
                },
                hi = if (c["hi"] == Json.Null) null else c["hi"].obj("hi").let { Anchor(it["t"].num("hi.t"), it["mono"].num("hi.mono")) },
                wallRef = if (c["wallRef"] == Json.Null) null else c["wallRef"].obj("wallRef").let { WallRef(it["wall"].num("wallRef.wall"), it["mono"].num("wallRef.mono")) },
                wallStatus = wire(WallStatus.entries.toTypedArray(), c["wallStatus"].str("wallStatus"), { it.wire }, "wallStatus"),
                wallVerifiedBootId = c["wallVerifiedBootId"].strOrNull("wallVerifiedBootId"),
                lastSeen = if (c["lastSeen"] == Json.Null) null else c["lastSeen"].obj("lastSeen").let {
                    LastSeen(it["bootId"].str("lastSeen.bootId"), it["mono"].num("lastSeen.mono"), it["wall"].num("lastSeen.wall"), it["lo"].numOrNull("lastSeen.lo"))
                },
                pendingSync = if (c["pendingSync"] == Json.Null) null else c["pendingSync"].obj("pendingSync").let {
                    PendingSync(it["nonce"].str("pendingSync.nonce"), it["bootId"].str("pendingSync.bootId"), it["mono"].num("pendingSync.mono"))
                },
            ),
            guardianRoster = if (root["guardianRoster"] == Json.Null) null else root["guardianRoster"].obj("guardianRoster").let { r ->
                StoredGuardianRoster(
                    version = r["version"].num("roster.version"),
                    iat = r["iat"].num("roster.iat"),
                    grantPolicy = wire(GrantPolicy.entries.toTypedArray(), r["grantPolicy"].str("grantPolicy"), { it.wire }, "grantPolicy"),
                    guardians = r["guardians"].arr("guardians").map { g ->
                        val f = g.obj("guardian")
                        StoredGuardian(
                            f["gid"].str("gid"), key(f["jwk"], "guardian.jwk"), f["kid"].str("guardian.kid"),
                            wire(GuardianStatus.entries.toTypedArray(), f["status"].str("status"), { it.wire }, "guardian.status"),
                        )
                    },
                )
            },
            classrooms = root["classrooms"].obj("classrooms").mapValues { (_, v) ->
                val r = v.obj("classroom")
                StoredClassroom(
                    r["version"].num("classroom.version"), r["iat"].num("classroom.iat"), r["member"].bool("classroom.member"),
                    r["teachers"].arr("teachers").map { t ->
                        val f = t.obj("teacher")
                        StoredTeacher(f["tid"].str("tid"), key(f["jwk"], "teacher.jwk"), f["kid"].str("teacher.kid"))
                    },
                )
            },
            statements = root["statements"].obj("statements").mapValues { (_, v) ->
                val f = v.obj("statement")
                when (f["kind"].str("kind")) {
                    "revoke" -> StoredStatement.Revoke(f["seq"].num("seq"), f["iat"].num("iat"), f["kid"].str("kid"))
                    "grant" -> StoredStatement.Grant(
                        seq = f["seq"].num("seq"), iat = f["iat"].num("iat"), kid = f["kid"].str("kid"),
                        validFrom = f["validFrom"].num("validFrom"), validUntil = f["validUntil"].num("validUntil"),
                        windows = intervalList(f["windows"], "windows"),
                        classroomIds = if (f["classroomIds"] == Json.Null) null else f["classroomIds"].arr("classroomIds").map { it.str("classroomId") },
                    )
                    else -> fail("statement.kind")
                }
            },
            sessions = root["sessions"].obj("sessions").mapValues { (_, v) ->
                val f = v.obj("session")
                StoredSession(
                    f["sessionId"].str("sessionId"), f["classroomId"].str("classroomId"), f["cmdId"].str("cmdId"), f["tid"].str("tid"),
                    f["iat"].num("iat"), f["nbf"].numOrNull("nbf"), f["exp"].num("exp"),
                )
            },
            ended = root["ended"].arr("ended").map {
                val f = it.obj("ended")
                EndedSession(
                    f["sessionId"].str("sessionId"), f["classroomId"].str("classroomId"),
                    wire(EndedKind.entries.toTypedArray(), f["kind"].str("ended.kind"), { k -> k.wire }, "ended.kind"),
                    f["keepUntil"].numOrNull("keepUntil"),
                )
            },
        )
    }

    /** Decodifica bytes persistidos; null si no son un estado válido (archivo alterado o de otra versión). */
    fun decodeBytes(bytes: ByteArray): DeviceState? = try {
        CanonicalJson.parse(bytes)?.let { decode(it) }
    } catch (_: DecodeException) {
        null
    }
}
