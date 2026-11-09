import type { Policy } from './types.ts';

const SECOND = 1_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Política por defecto. Se fija en el enrolamiento y no puede cambiarse con mensajes de red.
 * Las cotas garantizan el kill-switch: ningún bloqueo dura más que maxSessionMs ni que la ventana del tutor.
 */
export const DEFAULT_POLICY: Policy = Object.freeze({
  clockDriftPpm: 200,
  wallToleranceMs: 5 * SECOND,
  wallJumpToleranceMs: 5 * SECOND,
  trustWallAfterReboot: false,
  staleEnvToleranceMs: 60 * SECOND,
  maxBootCreditMs: 10 * 60 * SECOND,
  maxSyncRttMs: 10 * SECOND,
  maxClockSkewMs: 5 * 60 * SECOND,
  maxWindowMs: 10 * HOUR,
  maxWindowsPerGrant: 64,
  maxGrantValidityMs: 8 * DAY,
  maxSessionMs: 6 * HOUR,
  maxPlanAheadMs: 7 * DAY,
  maxActiveSessions: 256,
  maxEndedSessions: 2_048,
  maxTokenLength: 65_536,
});

const LIMITS: { readonly [K in keyof Policy]: Policy[K] extends boolean ? null : readonly [number, number] } = {
  clockDriftPpm: [0, 10_000],
  wallToleranceMs: [0, HOUR],
  wallJumpToleranceMs: [0, HOUR],
  trustWallAfterReboot: null,
  staleEnvToleranceMs: [0, HOUR],
  maxBootCreditMs: [0, DAY],
  maxSyncRttMs: [1, 5 * 60 * SECOND],
  maxClockSkewMs: [0, HOUR],
  maxWindowMs: [1, DAY],
  maxWindowsPerGrant: [1, 256],
  maxGrantValidityMs: [1, 31 * DAY],
  maxSessionMs: [1, DAY],
  maxPlanAheadMs: [0, 31 * DAY],
  maxActiveSessions: [1, 1_024],
  maxEndedSessions: [1, 16_384],
  maxTokenLength: [1_024, 1_048_576],
};

/** Combina la política por defecto con ajustes y valida rangos. Lanza si algo es inválido. */
export function resolvePolicy(overrides: Partial<Policy> = {}): Policy {
  const merged: Record<string, unknown> = { ...DEFAULT_POLICY };
  for (const [key, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(LIMITS, key)) throw new RangeError(`política: clave desconocida ${key}`);
    if (value !== undefined) merged[key] = value;
  }
  for (const key of Object.keys(LIMITS) as (keyof Policy)[]) {
    const value = merged[key];
    const range = LIMITS[key];
    if (range === null) {
      if (typeof value !== 'boolean') throw new RangeError(`política: ${key} debe ser booleano`);
    } else if (!Number.isSafeInteger(value) || (value as number) < range[0] || (value as number) > range[1]) {
      throw new RangeError(`política: ${key} fuera de rango [${range[0]}, ${range[1]}]`);
    }
  }
  return Object.freeze(merged) as unknown as Policy;
}
