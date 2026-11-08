// Reloj confiable. Nunca usa la hora del sistema como verdad: mantiene una cota inferior (lo) y,
// si la hay, una cota superior (hi) de la hora real, ancladas en atestaciones firmadas por la
// autoridad de tiempo y extendidas con el reloj monotónico (inmune a cambios de hora y zona horaria).
//
//   lo(ahora) = lo.t + Δ − deriva(Δ)      hi(ahora) = hi.t + Δ + deriva(Δ)      Δ = mono − ancla.mono
//
// Tras un reinicio el monotónico vuelve a cero: lo continúa desde la última cota inferior vista
// (piso), así que la hora real nunca queda por debajo de lo. hi se pierde hasta la próxima sincronización.
// El reloj del sistema solo se usa si fue verificado contra una sincronización precisa, no saltó
// desde entonces y la hora automática está activa; aun así queda acotado por [lo, hi].

import type { Anchor, ClockReading, ClockState, Env, LoAnchor, Policy, TimePayload } from './types.ts';

export const EMPTY_CLOCK: ClockState = Object.freeze({
  bootId: null,
  lo: null,
  hi: null,
  wallRef: null,
  wallStatus: 'unverified',
  lastSeen: null,
  pendingSync: null,
});

/** ceil(Δ · ppm / 10⁶) con aritmética entera. Las implementaciones nativas deben usar la misma fórmula. */
export function driftAllowance(elapsedMs: number, ppm: number): number {
  return Math.floor((elapsedMs * ppm + 999_999) / 1_000_000);
}

export function loAt(anchor: Anchor, mono: number, ppm: number): number {
  const elapsed = Math.max(0, mono - anchor.mono);
  return anchor.t + elapsed - driftAllowance(elapsed, ppm);
}

export function hiAt(anchor: Anchor, mono: number, ppm: number): number {
  const elapsed = Math.max(0, mono - anchor.mono);
  return anchor.t + elapsed + driftAllowance(elapsed, ppm);
}

export function validateEnv(env: Env): string | null {
  if (typeof env !== 'object' || env === null) return 'env ausente';
  if (!Number.isSafeInteger(env.monoMs) || env.monoMs < 0) return 'monoMs debe ser un entero >= 0';
  if (!Number.isSafeInteger(env.wallMs)) return 'wallMs debe ser un entero';
  if (typeof env.bootId !== 'string' || env.bootId.length < 1 || env.bootId.length > 128) return 'bootId inválido';
  if (env.autoTime !== true && env.autoTime !== false && env.autoTime !== null) return 'autoTime inválido';
  return null;
}

/** Lleva el reloj al instante de `env`: detecta reinicios y saltos del reloj del sistema. Pura. */
export function advanceClock(clock: ClockState, env: Env, policy: Policy): ClockState {
  const ppm = policy.clockDriftPpm;
  const sameBoot =
    clock.bootId === env.bootId && (clock.lastSeen === null || env.monoMs >= clock.lastSeen.mono);

  let next: ClockState;
  if (!sameBoot) {
    // Nuevo arranque (o monotónico que retrocede, tratado igual por seguridad).
    const floor = clock.lastSeen?.lo ?? null;
    const wallAtBoot = env.wallMs - env.monoMs;
    const wentBackwards = clock.lastSeen !== null && wallAtBoot < clock.lastSeen.wall - policy.wallToleranceMs;
    next = {
      bootId: env.bootId,
      lo: floor === null ? null : { t: floor, mono: 0, source: 'carried' },
      hi: null,
      wallRef: { wall: env.wallMs, mono: env.monoMs },
      wallStatus: wentBackwards ? 'tampered' : clock.wallStatus,
      lastSeen: clock.lastSeen,
      pendingSync: null,
    };
  } else {
    let wallStatus = clock.wallStatus;
    let wallRef = clock.wallRef;
    if (wallRef === null) {
      wallRef = { wall: env.wallMs, mono: env.monoMs };
    } else {
      // Dentro de un mismo arranque, (reloj del sistema − monotónico) es constante salvo que alguien cambie la hora.
      const elapsed = Math.max(0, env.monoMs - wallRef.mono);
      const skew = env.wallMs - env.monoMs - (wallRef.wall - wallRef.mono);
      if (Math.abs(skew) > policy.wallJumpToleranceMs + driftAllowance(elapsed, ppm)) {
        wallStatus = 'tampered';
        wallRef = { wall: env.wallMs, mono: env.monoMs };
      }
    }
    next = { ...clock, wallRef, wallStatus };
  }

  const lo = next.lo === null ? null : loAt(next.lo, env.monoMs, ppm);
  return { ...next, lastSeen: { bootId: env.bootId, mono: env.monoMs, wall: env.wallMs, lo } };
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
  const afterReboot = clock.lo.source === 'carried' && hi === null;

  const wallTrusted =
    env.autoTime === true &&
    clock.wallStatus === 'verified' &&
    (!afterReboot || policy.trustWallAfterReboot) &&
    env.wallMs >= lo - policy.wallToleranceMs &&
    (hi === null || env.wallMs <= hi + policy.wallToleranceMs);

  const now = wallTrusted ? Math.min(Math.max(env.wallMs, lo), hi ?? Number.MAX_SAFE_INTEGER) : lo;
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
 * Incorpora una atestación de hora ya verificada. Sin nonce (o con nonce que no coincide) solo puede
 * subir la cota inferior: una atestación vieja repetida nunca atrasa el reloj.
 * Con el nonce pendiente, la ida y vuelta medida da también la cota superior: t ≤ real ≤ t + rtt.
 */
export function applyTimeAttestation(clock: ClockState, env: Env, payload: TimePayload, policy: Policy): ClockState {
  const ppm = policy.clockDriftPpm;
  const mono = env.monoMs;
  const currentLo = clock.lo === null ? null : loAt(clock.lo, mono, ppm);
  const currentHi = clock.hi === null ? null : hiAt(clock.hi, mono, ppm);

  // ¿Responde a nuestra solicitud pendiente? Entonces la ida y vuelta acota la hora real.
  let pendingSync = clock.pendingSync;
  let rtt: number | null = null;
  if (
    payload.nonce !== undefined &&
    pendingSync !== null &&
    pendingSync.nonce === payload.nonce &&
    pendingSync.bootId === env.bootId
  ) {
    const measured = mono - pendingSync.mono;
    pendingSync = null;
    if (measured >= 0 && measured <= policy.maxSyncRttMs) rtt = measured;
  }

  let lo: LoAnchor;
  let hi: Anchor | null = clock.hi;
  let wallStatus = clock.wallStatus;
  let wallRef = clock.wallRef;

  if (rtt !== null) {
    // Sincronización precisa con nonce fresco: la hora real está en [t, t + rtt]. Prevalece sobre lo guardado.
    const upper = payload.t + rtt;
    const keepLo = currentLo !== null && currentLo >= payload.t && currentLo <= upper;
    lo = { t: keepLo ? currentLo : payload.t, mono, source: 'server' };
    if (currentHi === null || upper < currentHi || currentHi < payload.t) hi = { t: upper, mono };
    const lower = loAt(lo, mono, ppm);
    const higher = hiAt(hi ?? { t: upper, mono }, mono, ppm);
    const consistent = env.wallMs >= lower - policy.wallToleranceMs && env.wallMs <= higher + policy.wallToleranceMs;
    wallStatus = consistent ? 'verified' : 'tampered';
    wallRef = { wall: env.wallMs, mono };
  } else {
    // Solo cota inferior: una atestación vieja repetida nunca atrasa el reloj.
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
    lastSeen: { bootId: env.bootId, mono, wall: env.wallMs, lo: loAt(lo, mono, ppm) },
  };
}
