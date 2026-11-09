// Tipos compartidos del núcleo. Todo instante es milisegundos epoch UTC (entero).

export type EcPublicJwk = {
  readonly kty: 'EC';
  readonly crv: 'P-256';
  readonly x: string;
  readonly y: string;
};

export const MESSAGE_TYPES = [
  'af-guardians+jws', // padrón de tutores del alumno (firma: escuela)
  'af-classroom+jws', // padrón del aula: docentes y alumnos (firma: escuela)
  'af-grant+jws', // autorización del tutor (firma: tutor)
  'af-revoke+jws', // revocación u oposición del tutor (firma: tutor)
  'af-cmd+jws', // orden del docente: bloquear / desbloquear (firma: docente)
  'af-time+jws', // atestación de hora (firma: autoridad de tiempo)
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

/** Intervalo semiabierto [inicio, fin). */
export type Interval = readonly [number, number];

export interface Policy {
  /** Deriva máxima admitida del reloj monotónico, en partes por millón. */
  readonly clockDriftPpm: number;
  /** Margen para comparar el reloj del sistema con los límites confiables. */
  readonly wallToleranceMs: number;
  /** Salto máximo del reloj del sistema (respecto del monotónico) que no se considera manipulación. */
  readonly wallJumpToleranceMs: number;
  /** Tras un reinicio, ¿se usa el reloj del sistema verificado en un arranque anterior? (por defecto no) */
  readonly trustWallAfterReboot: boolean;
  /** Retroceso máximo del monotónico, en el mismo arranque, que se toma como lectura vieja y no como reinicio. */
  readonly staleEnvToleranceMs: number;
  /** Tiempo desde el arranque que se acredita como máximo a la cota inferior tras un reinicio. */
  readonly maxBootCreditMs: number;
  /** Ida y vuelta máxima para que una sincronización cuente como precisa. */
  readonly maxSyncRttMs: number;
  /** Adelanto máximo admitido del `iat` de una orden respecto de la hora confiable. */
  readonly maxClockSkewMs: number;
  readonly maxWindowMs: number;
  readonly maxWindowsPerGrant: number;
  readonly maxGrantValidityMs: number;
  readonly maxSessionMs: number;
  readonly maxPlanAheadMs: number;
  readonly maxActiveSessions: number;
  readonly maxEndedSessions: number;
  readonly maxTokenLength: number;
}

/** Lecturas de la plataforma en el instante de la llamada. */
export interface Env {
  /** ms desde el arranque, incluye suspensión (Android elapsedRealtime, iOS mach_continuous_time). */
  readonly monoMs: number;
  /** Identifica el arranque actual (Android Settings.Global.BOOT_COUNT, iOS kern.boottime). */
  readonly bootId: string;
  /** Reloj del sistema, manipulable por el alumno. */
  readonly wallMs: number;
  /** Hora automática activa (Android AUTO_TIME, iOS requireAutomaticDateAndTime); null si se desconoce. */
  readonly autoTime: boolean | null;
}

// ---------- Cargas útiles firmadas (versión 1) ----------

export interface GuardianEntry {
  readonly gid: string;
  readonly jwk: EcPublicJwk;
  readonly status: 'active' | 'suspended';
}

export interface GuardianRosterPayload {
  readonly v: 1;
  readonly schoolId: string;
  readonly studentId: string;
  readonly version: number;
  readonly iat: number;
  readonly grantPolicy: 'any' | 'all';
  readonly guardians: readonly GuardianEntry[];
}

export interface TeacherEntry {
  readonly tid: string;
  readonly jwk: EcPublicJwk;
}

export interface ClassroomRosterPayload {
  readonly v: 1;
  readonly schoolId: string;
  readonly classroomId: string;
  readonly version: number;
  readonly iat: number;
  readonly teachers: readonly TeacherEntry[];
  readonly students: readonly string[];
}

export interface GrantPayload {
  readonly v: 1;
  readonly gid: string;
  readonly schoolId: string;
  readonly studentId: string;
  readonly seq: number;
  readonly iat: number;
  readonly validFrom: number;
  readonly validUntil: number;
  readonly windows: readonly Interval[];
  readonly classroomIds?: readonly string[];
}

export interface RevokePayload {
  readonly v: 1;
  readonly gid: string;
  readonly schoolId: string;
  readonly studentId: string;
  readonly seq: number;
  readonly iat: number;
}

export interface LockCommandPayload {
  readonly v: 1;
  readonly cmdId: string;
  readonly schoolId: string;
  readonly classroomId: string;
  readonly tid: string;
  readonly action: 'lock';
  readonly sessionId: string;
  readonly iat: number;
  readonly exp: number;
  readonly nbf?: number;
}

export interface UnlockCommandPayload {
  readonly v: 1;
  readonly cmdId: string;
  readonly schoolId: string;
  readonly classroomId: string;
  readonly tid: string;
  readonly action: 'unlock';
  readonly sessionId: string;
  readonly iat: number;
}

export type CommandPayload = LockCommandPayload | UnlockCommandPayload;

export interface TimePayload {
  readonly v: 1;
  readonly t: number;
  readonly nonce?: string;
}

// ---------- Estado persistido en el dispositivo del alumno ----------

export interface Enrollment {
  readonly deviceId: string;
  readonly studentId: string;
  readonly schoolId: string;
  /** Clave pública de la escuela, fijada en el enrolamiento presencial (no viene en el binario). */
  readonly schoolKey: EcPublicJwk;
  /** Clave pública de la autoridad de tiempo, fijada en el enrolamiento. */
  readonly timeKey: EcPublicJwk;
}

export interface StoredEnrollment extends Enrollment {
  readonly schoolKid: string;
  readonly timeKid: string;
}

export interface Anchor {
  /** Hora confiable (ms epoch) en el instante monotónico `mono`. */
  readonly t: number;
  readonly mono: number;
}

export interface LoAnchor extends Anchor {
  /** 'server': firmada por la autoridad de tiempo en este arranque; 'carried': arrastrada desde el arranque anterior. */
  readonly source: 'server' | 'carried';
}

export type WallStatus = 'unverified' | 'verified' | 'tampered';

export interface ClockState {
  readonly bootId: string | null;
  readonly lo: LoAnchor | null;
  readonly hi: Anchor | null;
  readonly wallRef: { readonly wall: number; readonly mono: number } | null;
  readonly wallStatus: WallStatus;
  /** Arranque en el que una sincronización precisa verificó el reloj del sistema. */
  readonly wallVerifiedBootId: string | null;
  readonly lastSeen: {
    readonly bootId: string;
    readonly mono: number;
    readonly wall: number;
    readonly lo: number | null;
  } | null;
  readonly pendingSync: { readonly nonce: string; readonly bootId: string; readonly mono: number } | null;
}

export interface StoredGuardian {
  readonly gid: string;
  readonly jwk: EcPublicJwk;
  readonly kid: string;
  readonly status: 'active' | 'suspended';
}

export interface StoredGuardianRoster {
  readonly version: number;
  readonly iat: number;
  readonly grantPolicy: 'any' | 'all';
  readonly guardians: readonly StoredGuardian[];
}

export interface StoredTeacher {
  readonly tid: string;
  readonly jwk: EcPublicJwk;
  readonly kid: string;
}

export interface StoredClassroom {
  readonly version: number;
  readonly iat: number;
  readonly member: boolean;
  readonly teachers: readonly StoredTeacher[];
}

export type StoredStatement =
  | {
      readonly kind: 'grant';
      readonly seq: number;
      readonly iat: number;
      readonly kid: string;
      readonly validFrom: number;
      readonly validUntil: number;
      readonly windows: readonly Interval[];
      readonly classroomIds: readonly string[] | null;
    }
  | {
      readonly kind: 'revoke';
      readonly seq: number;
      readonly iat: number;
      readonly kid: string;
    };

export interface StoredSession {
  readonly sessionId: string;
  readonly classroomId: string;
  readonly cmdId: string;
  readonly tid: string;
  readonly iat: number;
  readonly nbf: number | null;
  readonly exp: number;
}

export interface EndedSession {
  readonly sessionId: string;
  readonly classroomId: string;
  /** 'ended': la sesión existió y terminó; 'precancel': llegó el desbloqueo antes que el bloqueo. */
  readonly kind: 'ended' | 'precancel';
  /**
   * Hasta cuándo recordar que terminó (hora confiable). Pasado ese instante, una repetición de su
   * orden de bloqueo ya estaría vencida. null si no había hora confiable: se conserva hasta el tope.
   */
  readonly keepUntil: number | null;
}

export interface DeviceState {
  readonly v: 1;
  readonly enrollment: StoredEnrollment;
  readonly policy: Policy;
  readonly clock: ClockState;
  readonly guardianRoster: StoredGuardianRoster | null;
  readonly classrooms: Readonly<Record<string, StoredClassroom>>;
  readonly statements: Readonly<Record<string, StoredStatement>>;
  /** Sesiones de bloqueo vigentes o planificadas, por clave "classroomId/sessionId". */
  readonly sessions: Readonly<Record<string, StoredSession>>;
  readonly ended: readonly EndedSession[];
}

// ---------- Resultados ----------

export type IngestError =
  | 'TOO_LARGE'
  | 'MALFORMED'
  | 'NON_CANONICAL'
  | 'UNSUPPORTED_ALG'
  | 'UNKNOWN_TYPE'
  | 'SCHEMA'
  | 'UNKNOWN_SIGNER'
  | 'BAD_SIGNATURE'
  | 'WRONG_SCOPE'
  | 'ROLLBACK'
  | 'STALE'
  | 'REVOCATION_HELD'
  | 'NO_GUARDIAN_ROSTER'
  | 'NO_CLASSROOM_ROSTER'
  | 'NOT_ENROLLED_IN_CLASSROOM'
  | 'POLICY_LIMIT'
  | 'EXPIRED'
  | 'SESSION_ENDED'
  | 'NO_TRUSTED_TIME';

export type IngestEffect =
  | 'roster-updated'
  | 'classroom-updated'
  | 'statement-recorded'
  | 'time-anchored'
  | 'session-started'
  | 'session-updated'
  | 'session-ended'
  | 'no-op';

export type IngestResult =
  | { readonly ok: true; readonly type: MessageType; readonly effect: IngestEffect }
  | {
      readonly ok: false;
      readonly type: MessageType | null;
      readonly error: IngestError;
      readonly detail: string;
    };

export type TimeQuality = 'synced' | 'lower-bound' | 'wall-corroborated' | 'degraded' | 'none';

export interface ClockReading {
  /** Mejor estimación de la hora real usada para decidir; nunca adelantada respecto de lo verificable. */
  readonly now: number | null;
  /** Cota inferior garantizada de la hora real. */
  readonly lo: number | null;
  /** Cota superior de la hora real, si se conoce. */
  readonly hi: number | null;
  readonly quality: TimeQuality;
  readonly wallTrusted: boolean;
  readonly wallTampered: boolean;
}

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

export interface ActiveLock {
  readonly classroomId: string;
  readonly sessionId: string;
  readonly until: number;
}

export interface Decision {
  readonly locked: boolean;
  readonly reason: DecisionReason;
  /** Hora (en la escala confiable) en que termina el bloqueo; null si no hay bloqueo. */
  readonly lockedUntil: number | null;
  readonly locks: readonly ActiveLock[];
  /** Próximo instante en que la decisión puede cambiar sin recibir mensajes nuevos. */
  readonly nextChangeAt: number | null;
  readonly clock: ClockReading;
}

export interface PlannedLock {
  readonly classroomId: string;
  readonly sessionId: string;
  readonly start: number;
  readonly end: number;
}
