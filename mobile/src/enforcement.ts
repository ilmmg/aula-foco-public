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
  readonly decision: DecisionInfo | null;
}

interface NativeEnforcement {
  getStatus(): Promise<Status>;
  enroll(serverUrl: string, schoolId: string, studentId: string, ticket: string): Promise<Status>;
  startProtection(): Promise<void>;
  openAccessibilitySettings(): void;
  openAppDetails(): void;
  requestIgnoreBatteryOptimizations(): void;
  addListener(event: 'onDecision', listener: (decision: DecisionInfo) => void): EventSubscription;
}

const native = requireOptionalNativeModule<NativeEnforcement>('AulaFocoEnforcement');

function module(): NativeEnforcement {
  if (!native) throw new Error('El módulo nativo de Aula Foco no está disponible: usar un build de desarrollo (no Expo Go).');
  return native;
}

export const enforcement = {
  available: native !== null,
  getStatus: () => module().getStatus(),
  enroll: (serverUrl: string, schoolId: string, studentId: string, ticket: string) =>
    module().enroll(serverUrl, schoolId, studentId, ticket),
  startProtection: () => module().startProtection(),
  openAccessibilitySettings: () => module().openAccessibilitySettings(),
  openAppDetails: () => module().openAppDetails(),
  requestIgnoreBatteryOptimizations: () => module().requestIgnoreBatteryOptimizations(),
  onDecision: (listener: (decision: DecisionInfo) => void): (() => void) => {
    if (!native) return () => {};
    const sub = native.addListener('onDecision', listener);
    return () => sub.remove();
  },
};

export const REASON_TEXT: Record<DecisionReason, string> = {
  LOCKED: 'Pausa de clase en curso.',
  NO_TRUSTED_TIME: 'Sincronizando la hora con la escuela.',
  NO_SESSION: 'No hay ninguna pausa de clase activa.',
  SESSION_PENDING: 'Hay una pausa programada para más tarde.',
  SESSION_EXPIRED: 'La última pausa ya terminó.',
  NO_GUARDIAN_ROSTER: 'La escuela todavía no cargó a tus tutores.',
  NO_AUTHORIZATION: 'Tus tutores todavía no autorizaron pausas.',
  REVOKED_BY_GUARDIAN: 'Tu tutor se opuso a las pausas (art. 641 CCyC): el teléfono queda libre.',
  OUTSIDE_AUTHORIZED_WINDOW: 'El docente pidió una pausa, pero estás fuera del horario que autorizó tu tutor.',
};
