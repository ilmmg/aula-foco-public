// Cliente fino del módulo nativo AulaFocoEnforcement. La decisión la toma el núcleo en Kotlin
// (EngineStore) y la aplican el servicio en primer plano y el de accesibilidad, aunque la app esté
// cerrada. Desde JavaScript solo se muestra el estado y se guía la configuración.

import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export type DecisionReason =
  | 'LOCKED'
  | 'NO_TRUSTED_TIME'
  | 'NO_SESSION'
  | 'SESSION_PENDING'
  | 'SESSION_EXPIRED'
  | 'NO_GUARDIAN_ROSTER'
  | 'NO_AUTHORIZATION'
  | 'REVOKED_BY_GUARDIAN'
  | 'OUTSIDE_AUTHORIZED_WINDOW';

export interface DecisionInfo {
  readonly locked: boolean;
  readonly reason: DecisionReason;
  readonly lockedUntil: number | null;
  readonly nextChangeAt: number | null;
  readonly quality: string;
  readonly now: number | null;
}

export interface ConnectionInfo {
  readonly state: 'connected' | 'connecting' | 'disconnected' | 'revoked' | (string & {});
  readonly lastSyncAt: number | null;
  readonly lastAckAt: number | null;
}

export interface StatusUpdate {
  readonly revoked: boolean;
  readonly connection: ConnectionInfo;
  readonly deviceAdminEnabled?: boolean;
  readonly protectionDisabled?: boolean;
}

export interface Status {
  readonly enrolled: boolean;
  readonly revoked: boolean;
  readonly serverUrl: string | null;
  readonly schoolId: string | null;
  readonly studentId: string | null;
  readonly deviceId: string | null;
  readonly accessibilityEnabled: boolean;
  readonly batteryOptimizationIgnored: boolean;
  readonly notificationsEnabled: boolean;
  readonly deviceAdminEnabled?: boolean;
  readonly protectionDisabled?: boolean;
  readonly connection?: ConnectionInfo;
  readonly decision: DecisionInfo | null;
}

interface NativeEnforcement {
  getStatus(): Promise<Status>;
  enroll(serverUrl: string, schoolId: string, studentId: string, ticket: string): Promise<Status>;
  startProtection(): Promise<void>;
  openAccessibilitySettings(): boolean;
  openAppDetails(): boolean;
  requestIgnoreBatteryOptimizations(): boolean;
  requestDeviceAdmin(): boolean;
  addListener(event: 'onDecision', listener: (decision: DecisionInfo) => void): EventSubscription;
  addListener(event: 'onStatusChanged', listener: (update: StatusUpdate) => void): EventSubscription;
  addListener(event: 'onRevoked', listener: (payload: { revoked: boolean }) => void): EventSubscription;
}

const native = requireOptionalNativeModule<NativeEnforcement>('AulaFocoEnforcement');

function module(): NativeEnforcement {
  if (!native) {
    throw new Error('El módulo nativo de Aula Foco no está disponible: instalá el APK de Aula Foco (no funciona en Expo Go).');
  }
  return native;
}

/** Defensa adicional si algún fabricante no resuelve un Intent de Ajustes. */
function safeOpen(fn: () => boolean): boolean {
  try {
    return Boolean(fn());
  } catch {
    return false;
  }
}

export function requestDeviceAdmin(): boolean {
  return safeOpen(() => module().requestDeviceAdmin());
}

export const enforcement = {
  available: native !== null,
  getStatus: () => module().getStatus(),
  enroll: (serverUrl: string, schoolId: string, studentId: string, ticket: string) =>
    module().enroll(serverUrl, schoolId, studentId, ticket),
  startProtection: () => module().startProtection(),
  openAccessibilitySettings: () => safeOpen(() => module().openAccessibilitySettings()),
  openAppDetails: () => safeOpen(() => module().openAppDetails()),
  requestIgnoreBatteryOptimizations: () => safeOpen(() => module().requestIgnoreBatteryOptimizations()),
  requestDeviceAdmin,
  onDecision: (listener: (decision: DecisionInfo) => void): (() => void) => {
    if (!native) return () => {};
    const sub = native.addListener('onDecision', listener);
    return () => sub.remove();
  },
  onStatusChanged: (listener: (update: StatusUpdate) => void): (() => void) => {
    if (!native) return () => {};
    const sub = native.addListener('onStatusChanged', listener);
    return () => sub.remove();
  },
  onRevoked: (listener: () => void): (() => void) => {
    if (!native) return () => {};
    const sub = native.addListener('onRevoked', () => listener());
    return () => sub.remove();
  },
};

export const REASON_TEXT: Record<DecisionReason, string> = {
  LOCKED: 'Pausa de clase en curso.',
  NO_TRUSTED_TIME: 'Sincronizando la hora confiable con la escuela.',
  NO_SESSION: 'No hay ninguna pausa de clase activa.',
  SESSION_PENDING: 'Hay una pausa programada para más tarde.',
  SESSION_EXPIRED: 'La última pausa ya terminó.',
  NO_GUARDIAN_ROSTER: 'La escuela todavía no cargó a tus tutores.',
  NO_AUTHORIZATION: 'Tus tutores todavía no autorizaron pausas.',
  REVOKED_BY_GUARDIAN: 'Tu tutor se opuso a las pausas: tu teléfono queda libre.',
  OUTSIDE_AUTHORIZED_WINDOW: 'El docente pidió una pausa, pero estás fuera del horario que autorizó tu tutor.',
};

export const REASON_TITLE: Record<DecisionReason, string> = {
  LOCKED: 'Teléfono en pausa',
  NO_TRUSTED_TIME: 'Verificando la hora',
  NO_SESSION: 'Teléfono libre',
  SESSION_PENDING: 'Teléfono libre',
  SESSION_EXPIRED: 'Teléfono libre',
  NO_GUARDIAN_ROSTER: 'Teléfono libre',
  NO_AUTHORIZATION: 'Teléfono libre',
  REVOKED_BY_GUARDIAN: 'Teléfono libre',
  OUTSIDE_AUTHORIZED_WINDOW: 'Teléfono libre',
};
