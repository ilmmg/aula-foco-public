// Utilidades puras de presentación para la app del alumno (sin dependencias de React Native ni de core).
// Se prueban con node --test.

export { isCleartextUrl } from './qr.ts';

export type TimeQuality = 'synced' | 'lower-bound' | 'wall-corroborated' | 'degraded' | 'none';
export type Tone = 'ok' | 'info' | 'warn' | 'danger' | 'muted';

export const CLEARTEXT_WARNING_TEXT =
  'Conexión sin cifrar (solo desarrollo local). Para uso escolar usá HTTPS.';

export const PROTECTION_DISABLED_TEXT =
  'Protección contra desinstalación desactivada — tu docente ve PROTECTION_DISABLED';

export interface TimeQualityMeta {
  readonly label: string;
  readonly detail: string;
  readonly tone: Tone;
}

const UNKNOWN_TIME_META: TimeQualityMeta = {
  label: 'Estado desconocido',
  detail: 'Verificando la hora con la escuela.',
  tone: 'muted',
};

export const TIME_QUALITY_META: Record<TimeQuality, TimeQualityMeta> = {
  synced: {
    label: 'Hora verificada',
    detail: 'Sincronizada recientemente con la escuela.',
    tone: 'ok',
  },
  'lower-bound': {
    label: 'Estimación segura',
    detail: 'Sin conexión reciente; se usa el último anclaje monotónico.',
    tone: 'info',
  },
  'wall-corroborated': {
    label: 'Corroborada',
    detail: 'Confirmada con la hora de red automática del teléfono.',
    tone: 'info',
  },
  degraded: {
    label: 'Sincronización reducida',
    detail: 'Se mantiene el último tiempo confiable hasta reconectar.',
    tone: 'warn',
  },
  none: {
    label: 'Sin hora verificada',
    detail: 'Esperando la primera sincronización con la escuela.',
    tone: 'warn',
  },
};

export function getTimeQualityMeta(quality: string): TimeQualityMeta {
  if (quality in TIME_QUALITY_META) {
    return TIME_QUALITY_META[quality as TimeQuality];
  }
  return UNKNOWN_TIME_META;
}

export type ConnectionState = 'connected' | 'connecting' | 'disconnected' | 'revoked';

export interface ConnectionMeta {
  readonly label: string;
  readonly detail: string;
  readonly tone: Tone;
}

const UNKNOWN_CONNECTION_META: ConnectionMeta = {
  label: 'Sin información',
  detail: 'Verificando el enlace con la escuela.',
  tone: 'muted',
};

export const CONNECTION_META: Record<ConnectionState, ConnectionMeta> = {
  connected: {
    label: 'Conectado',
    detail: 'Enlace activo con el servidor escolar.',
    tone: 'ok',
  },
  connecting: {
    label: 'Conectando…',
    detail: 'Autenticando este teléfono con la escuela.',
    tone: 'info',
  },
  disconnected: {
    label: 'Sin conexión',
    detail: 'Las pausas siguen evaluándose localmente con el último estado recibido.',
    tone: 'warn',
  },
  revoked: {
    label: 'Desvinculado',
    detail: 'El servidor cerró la sesión porque se enroló otro teléfono.',
    tone: 'danger',
  },
};

export function getConnectionMeta(state: string | undefined | null): ConnectionMeta {
  if (state && state in CONNECTION_META) {
    return CONNECTION_META[state as ConnectionState];
  }
  return UNKNOWN_CONNECTION_META;
}

/**
 * Calcula cuántos milisegundos faltan hasta `untilMs` anclando el conteo a la hora confiable
 * `trustedNowMs` y al avance monotónico (`currentPerfMs - anchorPerfMs`). Si el núcleo todavía
 * no reportó `trustedNowMs`, recurre a `fallbackNowMs`.
 */
export function computeRemainingMs(
  untilMs: number | null,
  trustedNowMs: number | null,
  anchorPerfMs: number,
  currentPerfMs: number,
  fallbackNowMs: number,
): number | null {
  if (untilMs === null || !Number.isFinite(untilMs)) return null;
  const elapsed = Number.isFinite(currentPerfMs - anchorPerfMs) ? Math.max(0, currentPerfMs - anchorPerfMs) : 0;
  const estimatedNow =
    trustedNowMs !== null && Number.isFinite(trustedNowMs) ? trustedNowMs + elapsed : fallbackNowMs;
  return Math.max(0, Math.round(untilMs - estimatedNow));
}

export function formatRemaining(ms: number | null): string {
  if (ms === null) return '';
  if (ms <= 0) return 'Finalizando pausa…';
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours} h ${String(minutes).padStart(2, '0')} min`;
  }
  if (minutes > 0) {
    return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
  }
  return `${seconds} s`;
}

export function formatClockTime(epochMs: number | null): string {
  if (epochMs === null || !Number.isFinite(epochMs)) return '';
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}

export function shortId(value: string | null | undefined, visibleChars = 14): string {
  if (!value) return '—';
  if (value.length <= visibleChars) return value;
  return `${value.slice(0, visibleChars)}…`;
}

export function getPermissionSummary(status: {
  readonly enrolled: boolean;
  readonly accessibilityEnabled: boolean;
  readonly notificationsEnabled: boolean;
  readonly batteryOptimizationIgnored: boolean;
}): { ready: number; total: number; allReady: boolean; missingRecommended: number } {
  const checks = [
    status.enrolled,
    status.accessibilityEnabled,
    status.notificationsEnabled,
    status.batteryOptimizationIgnored,
  ];
  const ready = checks.filter(Boolean).length;
  const missingRecommended =
    (status.notificationsEnabled ? 0 : 1) + (status.batteryOptimizationIgnored ? 0 : 1);
  return { ready, total: checks.length, allReady: ready === checks.length, missingRecommended };
}

export function humanizeEnrollmentError(raw: unknown): string {
  const message =
    typeof raw === 'string'
      ? raw.trim()
      : raw instanceof Error
        ? raw.message.trim()
        : String(raw ?? '').trim();

  if (!message) {
    return 'No se pudo completar el enrolamiento. Intentá de nuevo.';
  }

  const lower = message.toLowerCase();

  // Errores de validación local de QR / URL que ya están escritos para el alumno.
  if (
    lower.startsWith('el código no es') ||
    lower.startsWith('versión de qr') ||
    lower.startsWith('qr inválido') ||
    lower.startsWith('falta la dirección') ||
    lower.startsWith('la dirección del servidor') ||
    lower.startsWith('pegá o escaneá') ||
    lower.startsWith('sin permiso de cámara')
  ) {
    return message;
  }

  if (lower.includes('ticket') && (lower.includes('expir') || lower.includes('venc'))) {
    return 'Este QR ya venció (dura 15 minutos). Pedí uno nuevo en la escuela.';
  }
  if (lower.includes('ticket') && (lower.includes('usado') || lower.includes('consum') || lower.includes('used'))) {
    return 'Este QR ya se usó antes. Cada código sirve una sola vez: pedí uno nuevo en la escuela.';
  }
  if (lower.includes('ticket') && (lower.includes('inválid') || lower.includes('invalid') || lower.includes('no encont'))) {
    return 'El ticket del QR no es válido o ya venció. Pedí un QR nuevo en la escuela.';
  }
  if (lower.includes('429') || lower.includes('rate') || lower.includes('demasiados')) {
    return 'Hubo demasiados intentos seguidos. Esperá unos segundos y volvé a probar.';
  }
  if (lower.includes('unable to resolve host') || lower.includes('unknownhost') || lower.includes('enotfound')) {
    return 'No se pudo encontrar el servidor de la escuela. Revisá que estés en el Wi-Fi escolar y que la dirección esté bien escrita.';
  }
  if (lower.includes('failed to connect') || lower.includes('econnrefused') || lower.includes('connectexception') || lower.includes('connection refused')) {
    return 'No se pudo conectar con el servidor de la escuela. Verificá que el servidor esté encendido y que estés en la misma red.';
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return 'El servidor tardó demasiado en responder. Revisá tu conexión y probá de nuevo.';
  }
  if (lower.includes('network') || lower.includes('socket') || lower.includes('cleartext')) {
    return 'Hubo un problema de red al conectar con la escuela. Revisá tu conexión e intentá otra vez.';
  }
  if (lower.includes('http 5') || lower.includes('500') || lower.includes('502') || lower.includes('503')) {
    return 'El servidor de la escuela tuvo un problema temporal. Esperá un momento y reintentá.';
  }
  if (lower.includes('http 404')) {
    return 'No se encontró el servicio de enrolamiento en esa dirección. Verificá la URL del servidor.';
  }
  if (lower.includes('url del servidor inválida')) {
    return 'La dirección del servidor debe empezar con http:// o https://.';
  }
  if (lower.includes('no corresponde a este teléfono')) {
    return 'La respuesta del servidor no coincidió con este teléfono. Pedí un QR nuevo e intentá otra vez.';
  }
  if (lower.includes('clave inválida')) {
    return 'El servidor devolvió datos de seguridad inválidos. Avisá en la escuela.';
  }
  if (lower.includes('módulo nativo')) {
    return 'Esta app necesita su módulo nativo: instalá el APK de Aula Foco (no funciona en Expo Go).';
  }

  return message;
}
