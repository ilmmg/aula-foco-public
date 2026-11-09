// Motor de decisión del dispositivo del alumno. Funciones puras: reciben el estado persistido y las
// lecturas de la plataforma (Env) y devuelven un estado nuevo; nunca leen la hora ni la red por su cuenta.
//
//   observe(estado, env)              → registra el paso del tiempo, reinicios y saltos de reloj; mantenimiento
//   beginTimeSync(estado, env, nonce) → prepara una sincronización precisa de hora
//   ingest(estado, env, token)        → incorpora un mensaje firmado (nunca lanza por el contenido del token)
//   decide(estado, env)               → ¿bloquear ahora? ¿hasta cuándo?
//   plan(estado, env, horizonte)      → bloqueos previstos (para armar horarios de iOS / alarmas Android)
//
// Un bloqueo exige las dos llaves: una sesión de bloqueo firmada por un docente del aula (llave 2) y
// una ventana autorizada por los tutores (llave 1) que contenga la hora confiable actual.
// La plataforma DEBE serializar las llamadas: leer estado y Env, llamar y persistir sin intercalar otra.

import { authorizedIntervals, type AuthorizationResult } from './authorization.ts';
import { advanceClock, applyTimeAttestation, beginSync, EMPTY_CLOCK, readClock, validateEnv } from './clock.ts';
import { clip, containing, normalize } from './intervals.ts';
import { jwkThumbprint, parsePublicJwk, publicKeyObject } from './jwk.ts';
import { parseJws, verifySignature, type ParsedJws } from './jws.ts';
import { resolvePolicy } from './policy.ts';
import {
  ID_RE,
  NONCE_RE,
  parseClassroomRoster,
  parseCommand,
  parseGrant,
  parseGuardianRoster,
  parseRevoke,
  parseTime,
} from './schema.ts';
import type {
  ActiveLock,
  Decision,
  DecisionReason,
  DeviceState,
  EcPublicJwk,
  EndedSession,
  Enrollment,
  Env,
  GrantPayload,
  IngestEffect,
  IngestError,
  IngestResult,
  Interval,
  MessageType,
  PlannedLock,
  Policy,
  StoredSession,
  StoredStatement,
} from './types.ts';

export interface IngestOutcome {
  readonly state: DeviceState;
  readonly result: IngestResult;
}

/** Salto máximo de seq por declaración: impide agotar el contador con un valor enorme. */
export const MAX_SEQ_STEP = 2 ** 20;

// ---------- utilidades ----------

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sessionKey(classroomId: string, sessionId: string): string {
  return `${classroomId}/${sessionId}`;
}

function getOwn<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function withEntry<T>(record: Readonly<Record<string, T>>, key: string, value: T): Record<string, T> {
  return { ...record, [key]: value };
}

function withoutEntries<T>(record: Readonly<Record<string, T>>, keys: readonly string[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) if (!keys.includes(key)) out[key] = value;
  return out;
}

/** Sesiones en orden determinista (clave por unidades UTF-16; los IDs son ASCII). */
function sortedSessions(state: DeviceState): StoredSession[] {
  return Object.keys(state.sessions)
    .sort(compareCodeUnits)
    .map((k) => state.sessions[k] as StoredSession);
}

function assertEnv(env: Env): void {
  const problem = validateEnv(env);
  if (problem !== null) throw new TypeError(`env: ${problem}`);
}

function accept(state: DeviceState, type: MessageType, effect: IngestEffect): IngestOutcome {
  return { state, result: { ok: true, type, effect } };
}

function reject(state: DeviceState, type: MessageType | null, error: IngestError, detail: string): IngestOutcome {
  return { state, result: { ok: false, type, error, detail } };
}

function verifiedBy(jws: ParsedJws, jwk: EcPublicJwk): boolean {
  const key = publicKeyObject(jwk);
  return key !== null && verifySignature(jws, key);
}

/**
 * Hasta cuándo recordar una sesión terminada: cualquier orden de bloqueo de esa sesión emitida antes
 * de ahora vence, como mucho, en ahora + maxClockSkewMs + maxPlanAheadMs + maxSessionMs.
 */
function keepUntilFrom(now: number | null, policy: Policy, atLeast = 0): number | null {
  if (now === null) return null;
  return Math.max(atLeast, now + policy.maxClockSkewMs + policy.maxPlanAheadMs + policy.maxSessionMs);
}

function hasTombstone(state: DeviceState, classroomId: string, sessionId: string): boolean {
  return state.ended.some((e) => e.classroomId === classroomId && e.sessionId === sessionId);
}

/** Termina sesiones (por clave), en orden determinista, dejando su registro de finalizadas. */
function endSessions(state: DeviceState, keys: readonly string[], now: number | null): DeviceState {
  if (keys.length === 0) return state;
  const ended: EndedSession[] = [...state.ended];
  for (const key of [...keys].sort(compareCodeUnits)) {
    const s = getOwn(state.sessions, key);
    if (s === undefined) continue;
    ended.push({
      sessionId: s.sessionId,
      classroomId: s.classroomId,
      kind: 'ended',
      keepUntil: keepUntilFrom(now, state.policy, s.exp),
    });
  }
  return trimEnded({ ...state, sessions: withoutEntries(state.sessions, keys), ended });
}

/**
 * Si el registro supera maxEndedSessions se descartan primero los desbloqueos anticipados
 * ('precancel', del más viejo al más nuevo) y luego las finalizadas con keepUntil más temprano
 * (null cuenta como el más tardío); en empate, la más vieja.
 */
function trimEnded(state: DeviceState): DeviceState {
  const max = state.policy.maxEndedSessions;
  const n = state.ended.length;
  if (n <= max) return state;
  const order = state.ended
    .map((e, index) => ({ e, index }))
    .sort((a, b) => {
      const ka = a.e.kind === 'precancel' ? 0 : 1;
      const kb = b.e.kind === 'precancel' ? 0 : 1;
      if (ka !== kb) return ka - kb;
      const ua = a.e.keepUntil ?? Number.MAX_SAFE_INTEGER;
      const ub = b.e.keepUntil ?? Number.MAX_SAFE_INTEGER;
      return ua - ub || a.index - b.index;
    });
  const drop = new Set(order.slice(0, n - max).map((x) => x.index));
  return { ...state, ended: state.ended.filter((_, i) => !drop.has(i)) };
}

/** Mantenimiento: vence sesiones, fija keepUntil pendientes y poda el registro. Lo hacen observe e ingest. */
function housekeep(state: DeviceState, env: Env): DeviceState {
  const { now } = readClock(state.clock, env, state.policy);
  if (now === null) return trimEnded(state);
  const expired = sortedSessions(state)
    .filter((s) => now >= s.exp)
    .map((s) => sessionKey(s.classroomId, s.sessionId));
  let next = endSessions(state, expired, now);
  const ended = next.ended
    .map((e) => (e.keepUntil === null ? { ...e, keepUntil: keepUntilFrom(now, next.policy) } : e))
    .filter((e) => e.keepUntil === null || now < e.keepUntil);
  next = { ...next, ended };
  return trimEnded(next);
}

// ---------- API pública ----------

export function createDeviceState(enrollment: Enrollment, policyOverrides: Partial<Policy> = {}): DeviceState {
  for (const key of ['deviceId', 'studentId', 'schoolId'] as const) {
    if (typeof enrollment[key] !== 'string' || !ID_RE.test(enrollment[key])) {
      throw new TypeError(`enrolamiento: ${key} inválido`);
    }
  }
  const schoolKey = parsePublicJwk(enrollment.schoolKey);
  const timeKey = parsePublicJwk(enrollment.timeKey);
  if (schoolKey === null) throw new TypeError('enrolamiento: clave de la escuela inválida');
  if (timeKey === null) throw new TypeError('enrolamiento: clave de la autoridad de tiempo inválida');
  return {
    v: 1,
    enrollment: {
      deviceId: enrollment.deviceId,
      studentId: enrollment.studentId,
      schoolId: enrollment.schoolId,
      schoolKey,
      timeKey,
      schoolKid: jwkThumbprint(schoolKey),
      timeKid: jwkThumbprint(timeKey),
    },
    policy: resolvePolicy(policyOverrides),
    clock: EMPTY_CLOCK,
    guardianRoster: null,
    classrooms: {},
    statements: {},
    sessions: {},
    ended: [],
  };
}

/** Registrar el paso del tiempo y hacer mantenimiento. La plataforma lo llama al arrancar, al encender
 *  la pantalla, ante cambios de hora o zona horaria, al apagarse y periódicamente, y persiste el resultado. */
export function observe(state: DeviceState, env: Env): DeviceState {
  assertEnv(env);
  return housekeep({ ...state, clock: advanceClock(state.clock, env, state.policy) }, env);
}

/** Inicia una sincronización precisa. El nonce DEBE salir de un generador criptográfico (≥ 128 bits)
 *  y usarse una sola vez; vuelve dentro de la hora firmada. */
export function beginTimeSync(state: DeviceState, env: Env, nonce: string): DeviceState {
  if (typeof nonce !== 'string' || !NONCE_RE.test(nonce)) throw new TypeError('nonce inválido');
  const observed = observe(state, env);
  return { ...observed, clock: beginSync(observed.clock, env, nonce) };
}

export function ingest(state: DeviceState, env: Env, token: unknown): IngestOutcome {
  const observed = observe(state, env);
  try {
    const parsed = parseJws(token, observed.policy.maxTokenLength);
    if (!parsed.ok) return reject(observed, null, parsed.error, parsed.detail);
    const jws = parsed.value;
    let outcome: IngestOutcome;
    switch (jws.typ) {
      case 'af-guardians+jws':
        outcome = ingestGuardianRoster(observed, jws);
        break;
      case 'af-classroom+jws':
        outcome = ingestClassroom(observed, env, jws);
        break;
      case 'af-grant+jws':
      case 'af-revoke+jws':
        outcome = ingestStatement(observed, jws);
        break;
      case 'af-cmd+jws':
        outcome = ingestCommand(observed, env, jws);
        break;
      case 'af-time+jws':
        outcome = ingestTime(observed, env, jws);
        break;
    }
    return outcome.result.ok ? { ...outcome, state: housekeep(outcome.state, env) } : outcome;
  } catch (error) {
    // Defensa en profundidad: un token jamás debe tumbar al llamador.
    const message = error instanceof Error ? error.message : 'desconocido';
    return reject(observed, null, 'MALFORMED', `error interno: ${message}`);
  }
}

// ---------- mensajes de la escuela ----------

function ingestGuardianRoster(state: DeviceState, jws: ParsedJws): IngestOutcome {
  const type = jws.typ;
  const { enrollment } = state;
  if (jws.kid !== enrollment.schoolKid) return reject(state, type, 'UNKNOWN_SIGNER', 'el padrón lo firma la escuela');
  if (!verifiedBy(jws, enrollment.schoolKey)) return reject(state, type, 'BAD_SIGNATURE', 'firma inválida');
  const parsed = parseGuardianRoster(jws.payload);
  if (!parsed.ok) return reject(state, type, 'SCHEMA', parsed.detail);
  const roster = parsed.value;
  if (roster.schoolId !== enrollment.schoolId || roster.studentId !== enrollment.studentId) {
    return reject(state, type, 'WRONG_SCOPE', 'el padrón es de otra escuela o de otro alumno');
  }
  const current = state.guardianRoster;
  if (current !== null && roster.version < current.version) {
    return reject(state, type, 'ROLLBACK', `versión ${roster.version} < ${current.version}`);
  }
  if (current !== null && roster.version === current.version) return accept(state, type, 'no-op');

  const guardians = roster.guardians.map((g) => ({ ...g, kid: jwkThumbprint(g.jwk) }));
  const gids = guardians.map((g) => g.gid);
  const kids = guardians.map((g) => g.kid);
  // Se olvidan las declaraciones de tutores que ya no figuran ni por gid ni por clave (baja explícita).
  const statements: Record<string, StoredStatement> = {};
  for (const gid of Object.keys(state.statements).sort(compareCodeUnits)) {
    const statement = state.statements[gid] as StoredStatement;
    if (gids.includes(gid) || kids.includes(statement.kid)) statements[gid] = statement;
  }
  return accept(
    {
      ...state,
      guardianRoster: { version: roster.version, iat: roster.iat, grantPolicy: roster.grantPolicy, guardians },
      statements,
    },
    type,
    'roster-updated',
  );
}

function ingestClassroom(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
  const type = jws.typ;
  const { enrollment } = state;
  if (jws.kid !== enrollment.schoolKid) return reject(state, type, 'UNKNOWN_SIGNER', 'el padrón del aula lo firma la escuela');
  if (!verifiedBy(jws, enrollment.schoolKey)) return reject(state, type, 'BAD_SIGNATURE', 'firma inválida');
  const parsed = parseClassroomRoster(jws.payload);
  if (!parsed.ok) return reject(state, type, 'SCHEMA', parsed.detail);
  const roster = parsed.value;
  if (roster.schoolId !== enrollment.schoolId) return reject(state, type, 'WRONG_SCOPE', 'el aula es de otra escuela');
  const current = getOwn(state.classrooms, roster.classroomId);
  if (current !== undefined && roster.version < current.version) {
    return reject(state, type, 'ROLLBACK', `versión ${roster.version} < ${current.version}`);
  }
  if (current !== undefined && roster.version === current.version) return accept(state, type, 'no-op');

  const member = roster.students.includes(enrollment.studentId);
  // Un aula ajena que nunca fue del alumno no se guarda; una que dejó de serlo se guarda sin docentes
  // (solo la versión, para impedir volver a un padrón viejo).
  if (!member && current === undefined) return accept(state, type, 'no-op');
  const teachers = member ? roster.teachers.map((t) => ({ ...t, kid: jwkThumbprint(t.jwk) })) : [];
  const teacherIds = teachers.map((t) => t.tid);
  const next: DeviceState = {
    ...state,
    classrooms: withEntry(state.classrooms, roster.classroomId, {
      version: roster.version,
      iat: roster.iat,
      member,
      teachers,
    }),
  };
  // Si el alumno salió del aula o el docente que abrió la sesión ya no está, esas sesiones terminan.
  const toEnd = sortedSessions(state)
    .filter((s) => s.classroomId === roster.classroomId && (!member || !teacherIds.includes(s.tid)))
    .map((s) => sessionKey(s.classroomId, s.sessionId));
  const { now } = readClock(state.clock, env, state.policy);
  return accept(endSessions(next, toEnd, now), type, 'classroom-updated');
}

// ---------- declaraciones de los tutores ----------

function ingestStatement(state: DeviceState, jws: ParsedJws): IngestOutcome {
  const type = jws.typ;
  const roster = state.guardianRoster;
  if (roster === null) return reject(state, type, 'NO_GUARDIAN_ROSTER', 'todavía no hay padrón de tutores');
  const guardian = roster.guardians.find((g) => g.kid === jws.kid);
  if (guardian === undefined) return reject(state, type, 'UNKNOWN_SIGNER', 'la clave no es de un tutor del padrón');
  if (!verifiedBy(jws, guardian.jwk)) return reject(state, type, 'BAD_SIGNATURE', 'firma inválida');

  const parsed = type === 'af-grant+jws' ? parseGrant(jws.payload) : parseRevoke(jws.payload);
  if (!parsed.ok) return reject(state, type, 'SCHEMA', parsed.detail);
  const payload = parsed.value;
  if (payload.gid !== guardian.gid) return reject(state, type, 'UNKNOWN_SIGNER', 'el gid no corresponde a la clave');
  if (payload.schoolId !== state.enrollment.schoolId || payload.studentId !== state.enrollment.studentId) {
    return reject(state, type, 'WRONG_SCOPE', 'la declaración es de otra escuela o de otro alumno');
  }

  let statement: StoredStatement;
  if (type === 'af-grant+jws') {
    const grant = payload as GrantPayload;
    const { policy } = state;
    if (grant.validUntil - grant.validFrom > policy.maxGrantValidityMs) {
      return reject(state, type, 'POLICY_LIMIT', 'vigencia mayor a la permitida');
    }
    if (grant.windows.length > policy.maxWindowsPerGrant) return reject(state, type, 'POLICY_LIMIT', 'demasiadas ventanas');
    if (grant.windows.some(([s, e]) => e - s > policy.maxWindowMs)) {
      return reject(state, type, 'POLICY_LIMIT', 'ventana más larga que la permitida');
    }
    statement = {
      kind: 'grant',
      seq: grant.seq,
      iat: grant.iat,
      kid: jws.kid,
      validFrom: grant.validFrom,
      validUntil: grant.validUntil,
      windows: grant.windows,
      classroomIds: grant.classroomIds ?? null,
    };
  } else {
    statement = { kind: 'revoke', seq: payload.seq, iat: payload.iat, kid: jws.kid };
  }

  const existing = getOwn(state.statements, guardian.gid);
  if (existing !== undefined) {
    // Una revocación solo la levanta la misma clave que la firmó.
    if (existing.kind === 'revoke' && existing.kid !== jws.kid) {
      return reject(state, type, 'REVOCATION_HELD', 'hay una revocación firmada con otra clave de este tutor');
    }
    if (statement.seq < existing.seq) return reject(state, type, 'STALE', `seq ${statement.seq} < ${existing.seq}`);
    if (statement.seq === existing.seq) {
      // Empate: la revocación prevalece; cualquier otro empate se ignora.
      if (!(statement.kind === 'revoke' && existing.kind === 'grant')) return accept(state, type, 'no-op');
    }
  }
  if (statement.seq > (existing?.seq ?? 0) + MAX_SEQ_STEP) {
    return reject(state, type, 'POLICY_LIMIT', 'salto de seq demasiado grande');
  }
  return accept({ ...state, statements: withEntry(state.statements, guardian.gid, statement) }, type, 'statement-recorded');
}

// ---------- órdenes del docente ----------

function ingestCommand(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
  const type = jws.typ;
  const classroomIds = Object.keys(state.classrooms).sort(compareCodeUnits);
  if (classroomIds.length === 0) return reject(state, type, 'NO_CLASSROOM_ROSTER', 'todavía no hay padrón de aula');
  const signer = classroomIds
    .flatMap((id) => (state.classrooms[id] as (typeof state.classrooms)[string]).teachers)
    .find((t) => t.kid === jws.kid);
  if (signer === undefined) return reject(state, type, 'UNKNOWN_SIGNER', 'la clave no es de un docente de un aula del alumno');
  if (!verifiedBy(jws, signer.jwk)) return reject(state, type, 'BAD_SIGNATURE', 'firma inválida');
  const parsed = parseCommand(jws.payload);
  if (!parsed.ok) return reject(state, type, 'SCHEMA', parsed.detail);
  const cmd = parsed.value;

  const classroom = getOwn(state.classrooms, cmd.classroomId);
  if (classroom === undefined) return reject(state, type, 'NO_CLASSROOM_ROSTER', 'aula desconocida');
  const teacher = classroom.teachers.find((t) => t.kid === jws.kid);
  if (teacher === undefined || teacher.tid !== cmd.tid) {
    return reject(state, type, 'UNKNOWN_SIGNER', 'el docente no pertenece a esta aula');
  }
  if (cmd.schoolId !== state.enrollment.schoolId) return reject(state, type, 'WRONG_SCOPE', 'la orden es de otra escuela');
  if (!classroom.member) return reject(state, type, 'NOT_ENROLLED_IN_CLASSROOM', 'el alumno no está en esta aula');

  const { policy } = state;
  const reading = readClock(state.clock, env, policy);
  const now = reading.now;
  const key = sessionKey(cmd.classroomId, cmd.sessionId);
  const active = getOwn(state.sessions, key);
  const ended = hasTombstone(state, cmd.classroomId, cmd.sessionId);

  if (cmd.action === 'unlock') {
    if (active !== undefined) return accept(endSessions(state, [key], now), type, 'session-ended');
    if (ended) return accept(state, type, 'no-op');
    // Desbloqueo que llega antes que su bloqueo: se recuerda para que ese bloqueo no se aplique después.
    const tombstone: EndedSession = {
      sessionId: cmd.sessionId,
      classroomId: cmd.classroomId,
      kind: 'precancel',
      keepUntil: keepUntilFrom(now, policy),
    };
    return accept(trimEnded({ ...state, ended: [...state.ended, tombstone] }), type, 'no-op');
  }

  if (ended) return reject(state, type, 'SESSION_ENDED', 'esa sesión ya terminó');
  if (now === null) return reject(state, type, 'NO_TRUSTED_TIME', 'sin hora confiable no se aceptan bloqueos');
  const start = cmd.nbf ?? cmd.iat;
  if (cmd.exp - start > policy.maxSessionMs) return reject(state, type, 'POLICY_LIMIT', 'sesión más larga que la permitida');
  if (cmd.nbf !== undefined && cmd.nbf - cmd.iat > policy.maxPlanAheadMs) {
    return reject(state, type, 'POLICY_LIMIT', 'planificada con demasiada anticipación');
  }
  // El iat se compara con una cota SUPERIOR de la hora real; con solo la inferior no se puede saber si es futuro.
  const upper = reading.hi ?? (reading.wallTrusted ? now : null);
  if (upper !== null && cmd.iat > upper + policy.maxClockSkewMs) {
    return reject(state, type, 'POLICY_LIMIT', 'iat en el futuro');
  }
  if (cmd.exp <= now) return reject(state, type, 'EXPIRED', 'la orden ya venció');

  const session: StoredSession = {
    sessionId: cmd.sessionId,
    classroomId: cmd.classroomId,
    cmdId: cmd.cmdId,
    tid: cmd.tid,
    iat: cmd.iat,
    nbf: cmd.nbf ?? null,
    exp: cmd.exp,
  };
  if (active !== undefined) {
    if (active.tid !== cmd.tid) return reject(state, type, 'WRONG_SCOPE', 'la sesión la abrió otro docente');
    if (cmd.iat <= active.iat) return accept(state, type, 'no-op');
    return accept({ ...state, sessions: withEntry(state.sessions, key, session) }, type, 'session-updated');
  }
  if (Object.keys(state.sessions).length >= policy.maxActiveSessions) {
    return reject(state, type, 'POLICY_LIMIT', 'demasiadas sesiones guardadas');
  }
  return accept({ ...state, sessions: withEntry(state.sessions, key, session) }, type, 'session-started');
}

// ---------- hora ----------

function ingestTime(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
  const type = jws.typ;
  const { enrollment } = state;
  if (jws.kid !== enrollment.timeKid) return reject(state, type, 'UNKNOWN_SIGNER', 'la hora la firma la autoridad de tiempo');
  if (!verifiedBy(jws, enrollment.timeKey)) return reject(state, type, 'BAD_SIGNATURE', 'firma inválida');
  const parsed = parseTime(jws.payload);
  if (!parsed.ok) return reject(state, type, 'SCHEMA', parsed.detail);
  return accept(
    { ...state, clock: applyTimeAttestation(state.clock, env, parsed.value, state.policy) },
    type,
    'time-anchored',
  );
}

// ---------- decisión ----------

const REASON_PRIORITY: readonly DecisionReason[] = [
  'REVOKED_BY_GUARDIAN',
  'NO_GUARDIAN_ROSTER',
  'NO_AUTHORIZATION',
  'OUTSIDE_AUTHORIZED_WINDOW',
  'SESSION_PENDING',
  'SESSION_EXPIRED',
];

/** Autorización por aula, calculada una sola vez por llamada. */
function authCache(state: DeviceState): (classroomId: string) => AuthorizationResult {
  const cache = new Map<string, AuthorizationResult>();
  return (classroomId) => {
    let result = cache.get(classroomId);
    if (result === undefined) {
      result = authorizedIntervals(state, classroomId);
      cache.set(classroomId, result);
    }
    return result;
  };
}

/** Tramos [inicio, fin) en que una sesión bloquearía, desde `from`. */
function sessionSegments(session: StoredSession, intervals: readonly Interval[], from: number): Interval[] {
  return clip(intervals, Math.max(from, session.nbf ?? session.iat), session.exp);
}

export function decide(state: DeviceState, env: Env): Decision {
  assertEnv(env);
  const clock = advanceClock(state.clock, env, state.policy);
  const reading = readClock(clock, env, state.policy);
  if (reading.now === null) {
    return { locked: false, reason: 'NO_TRUSTED_TIME', lockedUntil: null, locks: [], nextChangeAt: null, clock: reading };
  }
  const now = reading.now;
  const auth = authCache({ ...state, clock });
  const locks: ActiveLock[] = [];
  const reasons = new Set<DecisionReason>();
  const segments: Interval[] = [];

  for (const session of sortedSessions(state)) {
    const classroom = getOwn(state.classrooms, session.classroomId);
    if (classroom === undefined || !classroom.member) continue;
    if (now >= session.exp) {
      reasons.add('SESSION_EXPIRED');
      continue;
    }
    const authorization = auth(session.classroomId);
    if (!authorization.ok) {
      reasons.add(authorization.reason);
      continue;
    }
    segments.push(...sessionSegments(session, authorization.intervals, now));
    const start = session.nbf ?? session.iat;
    if (now < start) {
      reasons.add('SESSION_PENDING');
      continue;
    }
    const interval = containing(authorization.intervals, now);
    if (interval === null) {
      reasons.add('OUTSIDE_AUTHORIZED_WINDOW');
      continue;
    }
    locks.push({ classroomId: session.classroomId, sessionId: session.sessionId, until: Math.min(session.exp, interval[1]) });
  }

  // El bloqueo dura lo que dure el tramo continuo (posiblemente de varias sesiones) que contiene a "ahora".
  const merged = normalize(segments);
  const current = containing(merged, now);
  const locked = locks.length > 0;
  const lockedUntil = locked && current !== null ? current[1] : null;
  const nextStart = merged.find(([s]) => s > now)?.[0] ?? null;
  return {
    locked,
    reason: locked ? 'LOCKED' : (REASON_PRIORITY.find((r) => reasons.has(r)) ?? 'NO_SESSION'),
    lockedUntil,
    locks,
    nextChangeAt: locked ? lockedUntil : nextStart,
    clock: reading,
  };
}

/** Bloqueos previstos en [ahora, ahora + horizonte), por sesión: sirve para armar horarios DeviceActivity en iOS. */
export function plan(state: DeviceState, env: Env, horizonMs: number): PlannedLock[] {
  assertEnv(env);
  if (!Number.isSafeInteger(horizonMs) || horizonMs <= 0) throw new TypeError('horizonte inválido');
  const clock = advanceClock(state.clock, env, state.policy);
  const { now } = readClock(clock, env, state.policy);
  if (now === null) return [];
  const auth = authCache({ ...state, clock });
  const out: PlannedLock[] = [];
  for (const session of sortedSessions(state)) {
    const classroom = getOwn(state.classrooms, session.classroomId);
    if (classroom === undefined || !classroom.member) continue;
    const authorization = auth(session.classroomId);
    if (!authorization.ok) continue;
    for (const [start, end] of clip(sessionSegments(session, authorization.intervals, now), now, now + horizonMs)) {
      out.push({ classroomId: session.classroomId, sessionId: session.sessionId, start, end });
    }
  }
  return out.sort(
    (a, b) =>
      a.start - b.start ||
      compareCodeUnits(a.classroomId, b.classroomId) ||
      compareCodeUnits(a.sessionId, b.sessionId),
  );
}
