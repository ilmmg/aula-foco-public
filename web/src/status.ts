// Clasificación normativa de estados y motivos del protocolo de Aula Foco para UI clara y consistente.

import type { StudentAck } from './api.ts';

/** Umbral de "sin señal / sin conexión" según docs/plan-implementacion.md (Sprint 6: 2 min). */
export const STALE_ACK_MS = 2 * 60 * 1000;

export type StatusCategory =
  | 'locked'
  | 'free'
  | 'platform_off'
  | 'revoked'
  | 'offline'
  | 'unenrolled'
  | 'blocked_by_policy';

export interface StatusPresentation {
  readonly category: StatusCategory;
  readonly label: string;
  readonly code: string;
  readonly detail: string;
  readonly tone: 'danger' | 'success' | 'warning' | 'purple' | 'neutral';
  readonly isStale: boolean;
}

export const PLATFORM_OFF_REASONS = [
  'ACCESSIBILITY_OFF',
  'PLATFORM_AUTH_REVOKED',
  'PROTECTION_DISABLED',
] as const;

export type PlatformOffReason = (typeof PLATFORM_OFF_REASONS)[number];

export function isPlatformOffReason(reason: string | null | undefined): reason is PlatformOffReason {
  return typeof reason === 'string' && (PLATFORM_OFF_REASONS as readonly string[]).includes(reason);
}

export function reasonLabel(reason: string | null | undefined): string {
  switch (reason) {
    case 'LOCKED':
      return 'BLOQUEADO';
    case 'NO_SESSION':
      return 'Libre (sin orden activa)';
    case 'SESSION_EXPIRED':
      return 'Libre (sesión finalizada)';
    case 'SESSION_PENDING':
      return 'Bloqueo programado';
    case 'NO_TRUSTED_TIME':
      return 'Sin reloj confiable';
    case 'NO_GUARDIAN_ROSTER':
      return 'Sin padrón de tutores';
    case 'NO_AUTHORIZATION':
      return 'Sin autorización de tutor';
    case 'REVOKED_BY_GUARDIAN':
      return 'Revocado por tutor';
    case 'OUTSIDE_AUTHORIZED_WINDOW':
      return 'Fuera de horario autorizado';
    case 'ACCESSIBILITY_OFF':
      return 'Accesibilidad desactivada';
    case 'PLATFORM_AUTH_REVOKED':
      return 'Permiso de plataforma revocado';
    case 'PROTECTION_DISABLED':
      return 'Protección desactivada';
    default:
      return reason ?? 'Sin datos';
  }
}

export function timeQualityLabel(quality: string | null | undefined): string {
  switch (quality) {
    case 'synced':
      return 'Sincronizado';
    case 'lower-bound':
      return 'Cota inferior';
    case 'wall-corroborated':
      return 'Corroborado';
    case 'degraded':
      return 'Degradado';
    case 'none':
      return 'Sin sincronizar';
    default:
      return '—';
  }
}

export function formatThresholdLabel(thresholdMs = STALE_ACK_MS): string {
  const mins = Math.max(1, Math.round(thresholdMs / 60_000));
  return `> ${mins} min`;
}

export function classifyAck(
  ack: StudentAck,
  now = Date.now(),
  thresholdMs = STALE_ACK_MS,
): StatusPresentation {
  if (!ack.deviceEnrolled || ack.signal === 'unenrolled') {
    return {
      category: 'unenrolled',
      label: 'Sin teléfono',
      code: 'UNENROLLED',
      detail: 'Todavía no se escaneó el QR presencial',
      tone: 'neutral',
      isStale: false,
    };
  }

  const serverNoSignal = ack.noSignal === true || ack.signal === 'no_signal';
  const serverActive = ack.noSignal === false || ack.signal === 'active';
  const lastRef = ack.lastSeenAt ?? ack.updatedAt;
  const thresholdLabel = formatThresholdLabel(thresholdMs);

  if (serverNoSignal) {
    return {
      category: 'offline',
      label: `Sin señal (${thresholdLabel})`,
      code: ack.reason ?? 'NO_SIGNAL',
      detail:
        ack.reason && lastRef !== null
          ? `Último estado: ${reasonLabel(ack.reason)} (${formatRelativeTime(lastRef, now)})`
          : lastRef !== null
            ? `Última señal ${formatRelativeTime(lastRef, now)}`
            : 'Teléfono enrolado, sin señal ni acuse recibido todavía',
      tone: 'neutral',
      isStale: true,
    };
  }

  if (ack.locked === null || ack.updatedAt === null) {
    return {
      category: 'offline',
      label: ack.connected === true ? 'Sin acuse' : 'Sin señal',
      code: 'NO_ACK',
      detail:
        ack.connected === true
          ? 'Teléfono conectado, esperando primer acuse'
          : 'Teléfono enrolado, sin señal ni acuse recibido todavía',
      tone: 'neutral',
      isStale: ack.connected !== true,
    };
  }

  const fallbackStale = now - (lastRef ?? ack.updatedAt) > thresholdMs;
  const isStale = serverActive ? false : fallbackStale;
  if (isStale) {
    return {
      category: 'offline',
      label: `Sin señal (${thresholdLabel})`,
      code: ack.reason ?? 'NO_SIGNAL',
      detail: `Último estado: ${reasonLabel(ack.reason)} (${formatRelativeTime(lastRef, now)})`,
      tone: 'neutral',
      isStale: true,
    };
  }

  if (isPlatformOffReason(ack.reason)) {
    return {
      category: 'platform_off',
      label: reasonLabel(ack.reason),
      code: ack.reason,
      detail:
        ack.reason === 'PROTECTION_DISABLED'
          ? 'Protección adicional (Device Admin) o servicio desactivado por el alumno'
          : ack.reason === 'ACCESSIBILITY_OFF'
            ? 'Servicio de accesibilidad apagado; no puede aplicarse la pausa'
            : 'Permiso de plataforma revocado; revisar ajustes del teléfono',
      tone: 'warning',
      isStale: false,
    };
  }

  if (ack.locked) {
    return {
      category: 'locked',
      label: 'BLOQUEADO',
      code: 'LOCKED',
      detail: ack.lockedUntil ? `Hasta las ${formatTimeShort(ack.lockedUntil)}` : 'Bloqueo activo',
      tone: 'danger',
      isStale: false,
    };
  }

  if (ack.reason === 'REVOKED_BY_GUARDIAN') {
    return {
      category: 'revoked',
      label: 'Revocado por tutor',
      code: 'REVOKED_BY_GUARDIAN',
      detail: 'Oposición expresa vigente; no se puede bloquear',
      tone: 'purple',
      isStale: false,
    };
  }

  if (
    ack.reason === 'OUTSIDE_AUTHORIZED_WINDOW' ||
    ack.reason === 'NO_AUTHORIZATION' ||
    ack.reason === 'NO_TRUSTED_TIME' ||
    ack.reason === 'NO_GUARDIAN_ROSTER'
  ) {
    return {
      category: 'blocked_by_policy',
      label: reasonLabel(ack.reason),
      code: ack.reason,
      detail:
        ack.reason === 'OUTSIDE_AUTHORIZED_WINDOW'
          ? 'El reloj está fuera de la ventana del tutor'
          : ack.reason === 'NO_AUTHORIZATION'
            ? 'Falta autorización firmada del tutor'
            : ack.reason === 'NO_GUARDIAN_ROSTER'
              ? 'El teléfono aún no recibió padrón de tutores'
              : 'El teléfono aún no tiene reloj confiable',
      tone: 'warning',
      isStale: false,
    };
  }

  return {
    category: 'free',
    label: ack.reason === 'SESSION_PENDING' ? 'Programado' : 'Libre',
    code: ack.reason ?? 'NO_SESSION',
    detail:
      ack.reason === 'SESSION_EXPIRED'
        ? 'Sesión de bloqueo finalizada'
        : ack.reason === 'SESSION_PENDING'
          ? 'Orden programada por iniciar'
          : 'Sin orden de bloqueo activa',
    tone: 'success',
    isStale: false,
  };
}

export function formatTimeShort(ms: number): string {
  return new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
}

export function formatTimeFull(ms: number): string {
  return new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatRelativeTime(ms: number | null, now = Date.now()): string {
  if (ms === null) return 'nunca';
  const diffSec = Math.max(0, Math.round((now - ms) / 1000));
  if (diffSec < 5) return 'recién';
  if (diffSec < 60) return `hace ${diffSec} s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHr = Math.round(diffMin / 60);
  return `hace ${diffHr} h`;
}

export function formatDateTimeShort(ms: number): string {
  return new Date(ms).toLocaleString('es', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
