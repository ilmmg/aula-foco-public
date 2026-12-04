// Reloj confiable (equivale a core/src/clock.ts). Nunca usa la hora del sistema como verdad: mantiene
// una cota inferior (lo) y, si la hay, una cota superior (hi) de la hora real, ancladas en
// atestaciones firmadas y extendidas con el reloj monotónico (inmune a cambios de hora y zona).
//
//   lo(ahora) = lo.t + Δ − deriva(Δ)      hi(ahora) = hi.t + Δ + deriva(Δ)      Δ = mono − ancla.mono
//
// Invariante: la hora real siempre está en [lo, hi]. Nada que controle el alumno puede subir lo.

package com.aulafoco.core

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

enum class BootKind { FIRST, SAME, STALE, REBOOT, AMBIGUOUS }

object Clock {
    /** Topes numéricos donde la aritmética en double (JS) y Long coinciden. */
    const val MAX_MONO_MS = 1L shl 40 // ~34 años de uptime
    const val MAX_INSTANT_MS = 1L shl 47 // ~año 6429

    /** Identificador de arranque: ASCII visible sin comillas ni barra invertida, 1–128 caracteres. */
    val BOOT_ID_RE = Regex("[\\x21\\x23-\\x5B\\x5D-\\x7E]{1,128}")

    val EMPTY = ClockState(
        bootId = null,
        lo = null,
        hi = null,
        wallRef = null,
        wallStatus = WallStatus.UNVERIFIED,
        wallVerifiedBootId = null,
        lastSeen = null,
        pendingSync = null,
    )

    /**
     * ⌈Δ·ppm/10⁶⌉ con aritmética entera exacta, sin desbordar:
     * ⌊Δ/10⁶⌋·ppm + ⌈(Δ mod 10⁶)·ppm/10⁶⌉. Misma fórmula que la referencia.
     */
    fun driftAllowance(elapsedMs: Long, ppm: Long): Long {
        val q = Math.floorDiv(elapsedMs, 1_000_000L)
        val r = elapsedMs - q * 1_000_000L
        return q * ppm + Math.floorDiv(r * ppm + 999_999L, 1_000_000L)
    }

    fun loAt(t: Long, anchorMono: Long, mono: Long, ppm: Long): Long {
        val elapsed = max(0L, mono - anchorMono)
        return t + elapsed - driftAllowance(elapsed, ppm)
    }

    fun loAt(anchor: LoAnchor, mono: Long, ppm: Long): Long = loAt(anchor.t, anchor.mono, mono, ppm)

    fun hiAt(anchor: Anchor, mono: Long, ppm: Long): Long {
        val elapsed = max(0L, mono - anchor.mono)
        return anchor.t + elapsed + driftAllowance(elapsed, ppm)
    }

    /** El reloj del sistema es dato no confiable: se acota a [0, MAX_INSTANT_MS] y no se rechaza. */
    fun wallOf(env: Env): Long = min(max(env.wallMs, 0L), MAX_INSTANT_MS)

    fun validateEnv(env: Env): String? {
        if (env.monoMs < 0 || env.monoMs > MAX_MONO_MS) return "monoMs debe ser un entero en [0, $MAX_MONO_MS]"
        if (env.wallMs > CanonicalJson.MAX_SAFE_INTEGER || env.wallMs < -CanonicalJson.MAX_SAFE_INTEGER) return "wallMs debe ser un entero"
        if (!BOOT_ID_RE.matches(env.bootId)) return "bootId inválido (1–128 caracteres ASCII visibles, sin comillas ni barra invertida)"
        return null
    }

    /** Tolerancia a saltos del reloj del sistema: fija + deriva acotada a la misma magnitud. */
    private fun jumpAllowance(elapsedMs: Long, policy: Policy): Long =
        policy.wallJumpToleranceMs + min(driftAllowance(elapsedMs, policy.clockDriftPpm), policy.wallJumpToleranceMs)

    fun classifyBoot(clock: ClockState, env: Env, policy: Policy): BootKind {
        val last = clock.lastSeen
        if (clock.bootId == null || last == null) return BootKind.FIRST
        if (env.bootId == clock.bootId) {
            if (env.monoMs >= last.mono) return BootKind.SAME
            return if (last.mono - env.monoMs <= policy.staleEnvToleranceMs) BootKind.STALE else BootKind.REBOOT
        }
        return if (env.monoMs >= last.mono) BootKind.AMBIGUOUS else BootKind.REBOOT
    }

    /** Lleva el reloj al instante de `env`: detecta reinicios y saltos del reloj del sistema. Pura. */
    fun advance(clock: ClockState, env: Env, policy: Policy): ClockState {
        val ppm = policy.clockDriftPpm
        val kind = classifyBoot(clock, env, policy)
        if (kind == BootKind.STALE) return clock
        val wall = wallOf(env)
        val mono = env.monoMs

        val next: ClockState = when (kind) {
            BootKind.FIRST -> clock.copy(bootId = env.bootId, wallRef = WallRef(wall, mono), pendingSync = null)
            BootKind.SAME -> {
                var wallStatus = clock.wallStatus
                var wallRef = clock.wallRef
                var wallVerifiedBootId = clock.wallVerifiedBootId
                if (wallRef == null) {
                    wallRef = WallRef(wall, mono)
                } else {
                    // Dentro de un arranque, (reloj del sistema − monotónico) es constante salvo que cambien la hora.
                    val skew = wall - mono - (wallRef.wall - wallRef.mono)
                    if (abs(skew) > jumpAllowance(max(0L, mono - wallRef.mono), policy)) {
                        wallStatus = WallStatus.TAMPERED
                        wallVerifiedBootId = null
                        wallRef = WallRef(wall, mono)
                    }
                }
                clock.copy(wallRef = wallRef, wallStatus = wallStatus, wallVerifiedBootId = wallVerifiedBootId)
            }
            else -> {
                val last = clock.lastSeen!!
                val tampered: Boolean
                val anchorMono: Long
                if (kind == BootKind.AMBIGUOUS) {
                    // Vale en ambas lecturas (mismo arranque o reinicio): solo se acredita lo transcurrido desde lastSeen.
                    anchorMono = last.mono
                    val skew = wall - mono - (last.wall - last.mono)
                    tampered = abs(skew) > jumpAllowance(mono - last.mono, policy)
                } else {
                    anchorMono = max(0L, mono - policy.maxBootCreditMs)
                    tampered = wall - mono < last.wall - policy.wallToleranceMs
                }
                ClockState(
                    bootId = env.bootId,
                    lo = last.lo?.let { LoAnchor(it, anchorMono, LoSource.CARRIED) },
                    hi = null,
                    wallRef = WallRef(wall, mono),
                    wallStatus = if (tampered) WallStatus.TAMPERED else clock.wallStatus,
                    wallVerifiedBootId = if (tampered) null else clock.wallVerifiedBootId,
                    lastSeen = last,
                    pendingSync = null,
                )
            }
        }
        val lo = next.lo?.let { loAt(it, mono, ppm) }
        return next.copy(lastSeen = LastSeen(env.bootId, mono, wall, lo))
    }

    /** Lee el reloj ya avanzado al instante de `env`. */
    fun read(clock: ClockState, env: Env, policy: Policy): ClockReading {
        val ppm = policy.clockDriftPpm
        val wallTampered = clock.wallStatus == WallStatus.TAMPERED
        val loAnchor = clock.lo ?: return ClockReading(null, null, null, TimeQuality.NONE, false, wallTampered)
        val lo = loAt(loAnchor, env.monoMs, ppm)
        val hi = clock.hi?.let { max(hiAt(it, env.monoMs, ppm), lo) }
        val wall = wallOf(env)

        val wallTrusted = env.autoTime == true &&
            clock.wallStatus == WallStatus.VERIFIED &&
            (clock.wallVerifiedBootId == env.bootId || policy.trustWallAfterReboot) &&
            wall >= lo - policy.wallToleranceMs &&
            (hi == null || wall <= hi + policy.wallToleranceMs)

        val now = if (wallTrusted) min(max(wall, lo), hi ?: MAX_INSTANT_MS) else lo
        val quality = when {
            hi != null -> TimeQuality.SYNCED
            loAnchor.source == LoSource.SERVER -> TimeQuality.LOWER_BOUND
            wallTrusted -> TimeQuality.WALL_CORROBORATED
            else -> TimeQuality.DEGRADED
        }
        return ClockReading(now, lo, hi, quality, wallTrusted, wallTampered)
    }

    fun beginSync(clock: ClockState, env: Env, nonce: String): ClockState =
        clock.copy(pendingSync = PendingSync(nonce, env.bootId, env.monoMs))

    /**
     * Incorpora una atestación de hora ya verificada (el reloj debe estar avanzado al instante de `env`).
     *  - Con el nonce pendiente y rtt ≤ maxSyncRttMs (precisa): la hora real está en [t, t + rtt].
     *    Si eso contradice la cota inferior (t + rtt < lo), se ignora: nunca se atrasa el reloj.
     *  - Sin nonce o con uno que no se pidió (solo cota inferior): lo sube si t es mayor; nunca baja.
     */
    fun applyTimeAttestation(clock: ClockState, env: Env, payload: TimePayload, policy: Policy): ClockState {
        val ppm = policy.clockDriftPpm
        val mono = env.monoMs
        val wall = wallOf(env)
        val currentLo = clock.lo?.let { loAt(it, mono, ppm) }
        val currentHi = clock.hi?.let { hiAt(it, mono, ppm) }

        var pendingSync = clock.pendingSync
        var rtt: Long? = null
        if (payload.nonce != null && pendingSync != null && pendingSync.nonce == payload.nonce && pendingSync.bootId == env.bootId) {
            val measured = mono - pendingSync.mono
            pendingSync = null // el nonce es de un solo uso
            if (measured >= 0 && measured <= policy.maxSyncRttMs) rtt = measured
        }

        val lo: LoAnchor
        var hi = clock.hi
        var wallStatus = clock.wallStatus
        var wallRef = clock.wallRef
        var wallVerifiedBootId = clock.wallVerifiedBootId

        if (rtt != null) {
            val upper = payload.t + rtt
            if (currentLo != null && upper < currentLo) {
                // Contradice lo que ya sabemos con certeza (p. ej. respuesta pre-firmada inyectada): se ignora.
                return clock.copy(pendingSync = pendingSync, lastSeen = LastSeen(env.bootId, mono, wall, currentLo))
            }
            lo = LoAnchor(if (currentLo != null && currentLo >= payload.t) currentLo else payload.t, mono, LoSource.SERVER)
            if (currentHi == null || upper < currentHi || currentHi < payload.t) hi = Anchor(upper, mono)
            // Verificación del reloj del sistema: hasta la mitad de la ida y vuelta más la tolerancia.
            val consistent = wall >= loAt(lo, mono, ppm) - policy.wallToleranceMs &&
                wall <= payload.t + rtt / 2 + policy.wallToleranceMs
            wallStatus = if (consistent) WallStatus.VERIFIED else WallStatus.TAMPERED
            wallVerifiedBootId = if (consistent) env.bootId else null
            wallRef = WallRef(wall, mono)
        } else {
            val current = clock.lo
            val raise = current == null ||
                currentLo == null ||
                payload.t > currentLo ||
                (payload.t == currentLo && current.source == LoSource.CARRIED)
            // Si current es null, raise ya es true.
            lo = current?.takeUnless { raise } ?: LoAnchor(payload.t, mono, LoSource.SERVER)
            if (currentHi != null && payload.t > currentHi) hi = null // la cota superior quedó contradicha
        }

        return clock.copy(
            lo = lo,
            hi = hi,
            pendingSync = pendingSync,
            wallStatus = wallStatus,
            wallRef = wallRef,
            wallVerifiedBootId = wallVerifiedBootId,
            lastSeen = LastSeen(env.bootId, mono, wall, loAt(lo, mono, ppm)),
        )
    }
}
