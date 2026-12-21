// Evaluación de presencia y heartbeat del lado servidor para los dispositivos de un aula.

export const NO_SIGNAL_MS = 120_000;

export type SignalState = 'active' | 'no_signal' | 'unenrolled';

export interface ClassroomAckRow {
  readonly studentId: string;
  readonly deviceEnrolled: boolean;
  readonly locked: boolean | null;
  readonly reason: string | null;
  readonly lockedUntil: number | null;
  readonly quality: string | null;
  readonly updatedAt: number | null;
}

export interface StudentPresence {
  readonly connected: boolean;
  readonly lastSeenAt: number | null;
}

export interface EvaluatedClassroomAck extends ClassroomAckRow {
  readonly connected: boolean;
  readonly lastSeenAt: number | null;
  readonly signal: SignalState;
  readonly noSignal: boolean;
}

export interface HeartbeatOptions {
  readonly now?: number;
  readonly noSignalMs?: number;
  readonly sessionActive: boolean;
}

/**
 * Combina el último acuse persistido de cada alumno con la presencia actual en el WebSocketHub
 * para detectar dispositivos sin señal (> noSignalMs) o aún no enrolados.
 */
export function evaluateClassroomHeartbeat(
  acks: readonly ClassroomAckRow[],
  getPresence: (studentId: string) => StudentPresence,
  options: HeartbeatOptions,
): EvaluatedClassroomAck[] {
  const now = options.now ?? Date.now();
  const noSignalMs = options.noSignalMs ?? NO_SIGNAL_MS;
  void options.sessionActive;

  return acks.map((ack) => {
    if (!ack.deviceEnrolled) {
      return {
        studentId: ack.studentId,
        deviceEnrolled: ack.deviceEnrolled,
        locked: ack.locked,
        reason: ack.reason,
        lockedUntil: ack.lockedUntil,
        quality: ack.quality,
        updatedAt: ack.updatedAt,
        connected: false,
        lastSeenAt: null,
        signal: 'unenrolled',
        noSignal: false,
      };
    }

    const presence = getPresence(ack.studentId);
    const lastSeenAt =
      ack.updatedAt !== null && presence.lastSeenAt !== null
        ? Math.max(ack.updatedAt, presence.lastSeenAt)
        : (ack.updatedAt ?? presence.lastSeenAt);
    const noSignal = lastSeenAt === null || now - lastSeenAt > noSignalMs;

    return {
      studentId: ack.studentId,
      deviceEnrolled: ack.deviceEnrolled,
      locked: ack.locked,
      reason: ack.reason,
      lockedUntil: ack.lockedUntil,
      quality: ack.quality,
      updatedAt: ack.updatedAt,
      connected: presence.connected,
      lastSeenAt,
      signal: noSignal ? 'no_signal' : 'active',
      noSignal,
    };
  });
}
