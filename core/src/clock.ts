// Reloj confiable. Nunca usa la hora del sistema como verdad: mantiene una cota inferior (lo) y,
// si la hay, una cota superior (hi) de la hora real, ancladas en atestaciones firmadas por la
// autoridad de tiempo y extendidas con el reloj monotónico (inmune a cambios de hora y zona horaria).
//
//   lo(ahora) = lo.t + Δ − deriva(Δ)      hi(ahora) = hi.t + Δ + deriva(Δ)      Δ = mono − ancla.mono
//
// Invariante: la hora real siempre está en [lo, hi]. Nada que controle el alumno puede subir lo.
// Tras un reinicio el monotónico vuelve a cero: lo continúa desde la última cota vista (piso),
// acreditando como mucho maxBootCreditMs de lo ya transcurrido desde el arranque.
// El reloj del sistema solo se usa si una sincronización precisa lo verificó, no saltó desde
// entonces y la hora automática está activa; aun así queda acotado por [lo, hi].

import type { Anchor, ClockReading, ClockState, Env, LoAnchor, Policy, TimePayload } from './types.ts';

/** Topes numéricos donde la aritmética en double (JS) e Int64 (Swift/Kotlin) coinciden. */
export const MAX_MONO_MS = 2 ** 40; // ~34 años de uptime
export const MAX_INSTANT_MS = 2 ** 47; // ~año 6429

/** Identificador de arranque: Android Settings.Global.BOOT_COUNT, iOS kern.bootsessionuuid. */
export const BOOT_ID_RE = /^[\x21\x23-\x5B\x5D-\x7E]{1,128}$/;

export const EMPTY_CLOCK: ClockState = Object.freeze({
  bootId: null,
  lo: null,
  hi: null,
  wallRef: null,
  wallStatus: 'unverified',
  wallVerifiedBootId: null,
  lastSeen: null,
  pendingSync: null,
});

/**
 * ⌈Δ·ppm/10⁶⌉ con aritmética entera exacta, sin desbordar 2⁵³:
 * ⌊Δ/10⁶⌋·ppm + ⌈(Δ mod 10⁶)·ppm/10⁶⌉. Los puertos nativos deben usar la misma fórmula.
 */
export function driftAllowance(elapsedMs: number, ppm: number): number {
  const q = Math.floor(elapsedMs / 1_000_000);
  const r = elapsedMs - q * 1_000_000;
  return q * ppm + Math.floor((r * ppm + 999_999) / 1_000_000);
}

export function loAt(anchor: Anchor, mono: number, ppm: number): number {
  const elapsed = Math.max(0, mono - anchor.mono);
  return anchor.t + elapsed - driftAllowance(elapsed, ppm);
}

export function hiAt(anchor: Anchor, mono: number, ppm: number): number {
  const elapsed = Math.max(0, mono - anchor.mono);
  return anchor.t + elapsed + driftAllowance(elapsed, ppm);
}

/** El reloj del sistema es dato no confiable: se acota a [0, MAX_INSTANT_MS] y no se rechaza. */
export function wallOf(env: Env): number {
  return Math.min(Math.max(env.wallMs, 0), MAX_INSTANT_MS);
}

export function validateEnv(env: Env): string | null {
  if (typeof env !== 'object' || env === null) return 'env ausente';
  if (!Number.isSafeInteger(env.monoMs) || env.monoMs < 0 || env.monoMs > MAX_MONO_MS) {
    return `monoMs debe ser un entero en [0, ${MAX_MONO_MS}]`;
  }
  if (!Number.isSafeInteger(env.wallMs)) return 'wallMs debe ser un entero';
  if (typeof env.bootId !== 'string' || !BOOT_ID_RE.test(env.bootId)) return 'bootId inválido (1–128 caracteres ASCII visibles, sin comillas ni barra invertida)';
  if (env.autoTime !== true && env.autoTime !== false && env.autoTime !== null) return 'autoTime inválido';
  return null;
}

/** Tolerancia a saltos del reloj del sistema: fija + deriva acotada a la misma magnitud. */
function jumpAllowance(elapsedMs: number, policy: Policy): number {
  return policy.wallJumpToleranceMs + Math.min(driftAllowance(elapsedMs, policy.clockDriftPpm), policy.wallJumpToleranceMs);
}

export type BootKind = 'first' | 'same' | 'stale' | 'reboot' | 'ambiguous';

/**
 * Clasifica la lectura respecto de la última vista:
 *  - same:      mismo arranque, monotónico que no retrocede.
 *  - stale:     mismo arranque, monotónico que retrocede poco: lectura vieja aplicada tarde. Se ignora.
 *  - reboot:    el monotónico volvió a empezar.
 *  - ambiguous: cambió bootId pero el monotónico siguió contando (no se sabe si reinició).
 */
export function classifyBoot(clock: ClockState, env: Env, policy: Policy): BootKind {
  const last = clock.lastSeen;
  if (clock.bootId === null || last === null) return 'first';
  if (env.bootId === clock.bootId) {
    if (env.monoMs >= last.mono) return 'same';
    return last.mono - env.monoMs <= policy.staleEnvToleranceMs ? 'stale' : 'reboot';
  }
  return env.monoMs >= last.mono ? 'ambiguous' : 'reboot';
}

/** Lleva el reloj al instante de `env`: detecta reinicios y saltos del reloj del sistema. Pura. */
export function advanceClock(clock: ClockState, env: Env, policy: Policy): ClockState {
  const ppm = policy.clockDriftPpm;
  const kind = classifyBoot(clock, env, policy);
  if (kind === 'stale') return clock;
  const wall = wallOf(env);
  const mono = env.monoMs;

  let next: ClockState;
  if (kind === 'first') {
    next = { ...clock, bootId: env.bootId, wallRef: { wall, mono }, pendingSync: null };
  } else if (kind === 'same') {
    let { wallStatus, wallRef, wallVerifiedBootId } = clock;
    if (wallRef === null) {
      wallRef = { wall, mono };
    } else {
      // Dentro de un arranque, (reloj del sistema − monotónico) es constante salvo que alguien cambie la hora.
      const skew = wall - mono - (wallRef.wall - wallRef.mono);
      if (Math.abs(skew) > jumpAllowance(Math.max(0, mono - wallRef.mono), policy)) {
        wallStatus = 'tampered';
        wallVerifiedBootId = null;
        wallRef = { wall, mono };
      }
    }
    next = { ...clock, wallRef, wallStatus, wallVerifiedBootId };
  } else {
    const last = clock.lastSeen as NonNullable<ClockState['lastSeen']>;
    let tampered: boolean;
    let anchorMono: number;
    if (kind === 'ambiguous') {
      // Vale en ambas lecturas (mismo arranque o reinicio): solo se acredita lo transcurrido desde lastSeen.
      anchorMono = last.mono;
      const skew = wall - mono - (last.wall - last.mono);
      tampered = Math.abs(skew) > jumpAllowance(mono - last.mono, policy);
    } else {
      anchorMono = Math.max(0, mono - policy.maxBootCreditMs);
      tampered = wall - mono < last.wall - policy.wallToleranceMs; // la hora al arrancar quedó antes que la última vista
    }
    const lo: LoAnchor | null = last.lo === null ? null : { t: last.lo, mono: anchorMono, source: 'carried' };
    next = {
      bootId: env.bootId,
      lo,
      hi: null,
      wallRef: { wall, mono },
      wallStatus: tampered ? 'tampered' : clock.wallStatus,
      wallVerifiedBootId: tampered ? null : clock.wallVerifiedBootId,
      lastSeen: last,
      pendingSync: null,
    };
  }

  const lo = next.lo === null ? null : loAt(next.lo, mono, ppm);
  return { ...next, lastSeen: { bootId: env.bootId, mono, wall, lo } };
}

/** Lee el reloj ya avanzado al instante de `env`. */
export function readClock(clock: ClockState, env: Env, policy: Policy): ClockReading {
  const ppm = policy.clockDriftPpm;
  const wallTampered = clock.wallStatus === 'tampered';
  if (clock.lo === null) {
    return { now: null, lo: null, hi: null, quality: 'none', wallTrusted: false, wallTampered };
  }
  const lo = loAt(clock.lo, env.monoMs, ppm);
  const hiRaw = clock.hi === null ? null : hiAt(clock.hi, env.monoMs, ppm);
  const hi = hiRaw === null ? null : Math.max(hiRaw, lo);
  const wall = wallOf(env);

  const wallTrusted =
    env.autoTime === true &&
    clock.wallStatus === 'verified' &&
    (clock.wallVerifiedBootId === env.bootId || policy.trustWallAfterReboot) &&
    wall >= lo - policy.wallToleranceMs &&
    (hi === null || wall <= hi + policy.wallToleranceMs);

  const now = wallTrusted ? Math.min(Math.max(wall, lo), hi ?? MAX_INSTANT_MS) : lo;
  const quality =
    hi !== null
      ? 'synced'
      : clock.lo.source === 'server'
        ? 'lower-bound'
        : wallTrusted
          ? 'wall-corroborated'
          : 'degraded';
  return { now, lo, hi, quality, wallTrusted, wallTampered };
}

export function beginSync(clock: ClockState, env: Env, nonce: string): ClockState {
  return { ...clock, pendingSync: { nonce, bootId: env.bootId, mono: env.monoMs } };
}

/**
 * Incorpora una atestación de hora ya verificada (el reloj debe estar avanzado al instante de `env`).
 *  - Con el nonce pendiente y rtt ≤ maxSyncRttMs (precisa): la hora real está en [t, t + rtt].
 *    Si eso contradice la cota inferior (t + rtt < lo), se ignora: nunca se atrasa el reloj.
 *  - Sin nonce o con uno que no se pidió (solo cota inferior): lo sube si t es mayor; nunca baja.
 */
export function applyTimeAttestation(clock: ClockState, env: Env, payload: TimePayload, policy: Policy): ClockState {
  const ppm = policy.clockDriftPpm;
  const mono = env.monoMs;
  const wall = wallOf(env);
  const currentLo = clock.lo === null ? null : loAt(clock.lo, mono, ppm);
  const currentHi = clock.hi === null ? null : hiAt(clock.hi, mono, ppm);

  let pendingSync = clock.pendingSync;
  let rtt: number | null = null;
  if (
    payload.nonce !== undefined &&
    pendingSync !== null &&
    pendingSync.nonce === payload.nonce &&
    pendingSync.bootId === env.bootId
  ) {
    const measured = mono - pendingSync.mono;
    pendingSync = null; // el nonce es de un solo uso
    if (measured >= 0 && measured <= policy.maxSyncRttMs) rtt = measured;
  }

  let lo: LoAnchor;
  let hi: Anchor | null = clock.hi;
  let { wallStatus, wallRef, wallVerifiedBootId } = clock;

  if (rtt !== null) {
    const upper = payload.t + rtt;
    if (currentLo !== null && upper < currentLo) {
      // Contradice lo que ya sabemos con certeza (p. ej. respuesta pre-firmada inyectada): se ignora.
      return { ...clock, pendingSync, lastSeen: { bootId: env.bootId, mono, wall, lo: currentLo } };
    }
    lo = { t: currentLo !== null && currentLo >= payload.t ? currentLo : payload.t, mono, source: 'server' };
    if (currentHi === null || upper < currentHi || currentHi < payload.t) hi = { t: upper, mono };
    // Verificación del reloj del sistema: hasta la mitad de la ida y vuelta más la tolerancia.
    const consistent =
      wall >= loAt(lo, mono, ppm) - policy.wallToleranceMs &&
      wall <= payload.t + Math.floor(rtt / 2) + policy.wallToleranceMs;
    wallStatus = consistent ? 'verified' : 'tampered';
    wallVerifiedBootId = consistent ? env.bootId : null;
    wallRef = { wall, mono };
  } else {
    const raise =
      clock.lo === null ||
      currentLo === null ||
      payload.t > currentLo ||
      (payload.t === currentLo && clock.lo.source === 'carried');
    lo = raise || clock.lo === null ? { t: payload.t, mono, source: 'server' } : clock.lo;
    if (currentHi !== null && payload.t > currentHi) hi = null; // la cota superior quedó contradicha
  }

  return {
    ...clock,
    lo,
    hi,
    pendingSync,
    wallStatus,
    wallRef,
    wallVerifiedBootId,
    lastSeen: { bootId: env.bootId, mono, wall, lo: loAt(lo, mono, ppm) },
  };
}
