// Motor de decisión del dispositivo del alumno. Funciones puras: reciben el estado persistido y las
// lecturas de la plataforma (Env) y devuelven un estado nuevo; nunca leen la hora ni la red por su cuenta.
//
//   observe(estado, env)              → registra el paso del tiempo, reinicios y saltos de reloj
//   beginTimeSync(estado, env, nonce) → prepara una sincronización precisa de hora
//   ingest(estado, env, token)        → incorpora un mensaje firmado
//   decide(estado, env)               → ¿bloquear ahora? ¿hasta cuándo?
//   plan(estado, env, horizonte)      → bloqueos previstos (para armar horarios de iOS / alarmas Android)
//
// Un bloqueo exige las dos llaves: una sesión de bloqueo firmada por un docente del aula (llave 2) y
// una ventana autorizada por los tutores (llave 1) que contenga la hora confiable actual.

import { authorizedIntervals } from './authorization.ts';
import { advanceClock, applyTimeAttestation, beginSync, EMPTY_CLOCK, readClock, validateEnv } from './clock.ts';
import { clip, containing } from './intervals.ts';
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
  GrantPayload,
  Env,
  IngestEffect,
  IngestError,
  IngestResult,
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

// ---------- utilidades ----------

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

function endSessions(state: DeviceState, ids: readonly string[]): DeviceState {
  if (ids.length === 0) return state;
  const ended: EndedSession[] = [...state.ended];
  for (const id of ids) {
    const session = getOwn(state.sessions, id);
    if (session !== undefined) ended.push({ sessionId: id, classroomId: session.classroomId, keepUntil: session.exp });
  }
  return { ...state, sessions: withoutEntries(state.sessions, ids), ended };
}

/** Vence sesiones terminadas por hora y poda el registro de sesiones finalizadas. */
function housekeep(state: DeviceState, env: Env): DeviceState {
  const { now } = readClock(state.clock, env, state.policy);
  let next = state;
  if (now !== null) {
    const expired = Object.values(state.sessions)
      .filter((s) => now >= s.exp)
      .map((s) => s.sessionId);
    next = endSessions(next, expired);
    next = { ...next, ended: next.ended.filter((e) => e.keepUntil === null || now < e.keepUntil) };
  }
  const max = next.policy.maxEndedSessions;
  if (next.ended.length > max) next = { ...next, ended: next.ended.slice(next.ended.length - max) };
  return next;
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

/** Registrar el paso del tiempo. La plataforma lo llama al arrancar, al encender la pantalla,
 *  ante cambios de hora o zona horaria y periódicamente, y persiste el resultado. */
export function observe(state: DeviceState, env: Env): DeviceState {
  assertEnv(env);
  return housekeep({ ...state, clock: advanceClock(state.clock, env, state.policy) }, env);
}

/** Inicia una sincronización precisa: el nonce viaja al servidor y vuelve dentro de la atestación. */
export function beginTimeSync(state: DeviceState, env: Env, nonce: string): DeviceState {
  if (typeof nonce !== 'string' || !NONCE_RE.test(nonce)) throw new TypeError('nonce inválido');
  const observed = observe(state, env);
  return { ...observed, clock: beginSync(observed.clock, env, nonce) };
}

export function ingest(state: DeviceState, env: Env, token: unknown): IngestOutcome {
  const observed = observe(state, env);
  const parsed = parseJws(token, observed.policy.maxTokenLength);
  if (!parsed.ok) return reject(observed, null, parsed.error, parsed.detail);
  const jws = parsed.value;
  let outcome: IngestOutcome;
  switch (jws.typ) {
    case 'af-guardians+jws':
      outcome = ingestGuardianRoster(observed, jws);
      break;
    case 'af-classroom+jws':
      outcome = ingestClassroom(observed, jws);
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
  return accept(
    {
      ...state,
      guardianRoster: {
        version: roster.version,
        iat: roster.iat,
        grantPolicy: roster.grantPolicy,
        guardians: roster.guardians.map((g) => ({ ...g, kid: jwkThumbprint(g.jwk) })),
      },
    },
    type,
    'roster-updated',
  );
}

function ingestClassroom(state: DeviceState, jws: ParsedJws): IngestOutcome {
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
  const teacherIds = roster.teachers.map((t) => t.tid);
  const next: DeviceState = {
    ...state,
    classrooms: withEntry(state.classrooms, roster.classroomId, {
      version: roster.version,
      iat: roster.iat,
      member,
      teachers: roster.teachers.map((t) => ({ ...t, kid: jwkThumbprint(t.jwk) })),
    }),
  };
  // Si el alumno salió del aula o el docente que bloqueó ya no está, esas sesiones terminan.
  const toEnd = Object.values(state.sessions)
    .filter((s) => s.classroomId === roster.classroomId && (!member || !teacherIds.includes(s.tid)))
    .map((s) => s.sessionId);
  return accept(endSessions(next, toEnd), type, 'classroom-updated');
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
    if (statement.seq < existing.seq) return reject(state, type, 'STALE', `seq ${statement.seq} < ${existing.seq}`);
    if (statement.seq === existing.seq) {
      // Empate: la revocación prevalece; cualquier otro empate se ignora.
      if (!(statement.kind === 'revoke' && existing.kind === 'grant')) return accept(state, type, 'no-op');
    }
  }
  return accept({ ...state, statements: withEntry(state.statements, guardian.gid, statement) }, type, 'statement-recorded');
}

// ---------- órdenes del docente ----------

function ingestCommand(state: DeviceState, env: Env, jws: ParsedJws): IngestOutcome {
  const type = jws.typ;
  const classrooms = Object.values(state.classrooms);
  if (classrooms.length === 0) return reject(state, type, 'NO_CLASSROOM_ROSTER', 'todavía no hay padrón de aula');
  const signer = classrooms.flatMap((c) => c.teachers).find((t) => t.kid === jws.kid);
  if (signer === undefined) return reject(state, type, 'UNKNOWN_SIGNER', 'la clave no es de un docente conocido');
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

  const { policy } = state;
  const { now } = readClock(state.clock, env, policy);
  const active = getOwn(state.sessions, cmd.sessionId);
  const alreadyEnded = state.ended.some((e) => e.sessionId === cmd.sessionId);

  if (cmd.action === 'unlock') {
    if (active !== undefined) {
      if (active.classroomId !== cmd.classroomId) return reject(state, type, 'WRONG_SCOPE', 'la sesión es de otra aula');
      return accept(endSessions(state, [cmd.sessionId]), type, 'session-ended');
    }
    if (alreadyEnded) return accept(state, type, 'no-op');
    // Desbloqueo que llega antes que su bloqueo: se recuerda para que ese bloqueo no se aplique después.
    const keepUntil = now === null ? null : now + policy.maxClockSkewMs + policy.maxPlanAheadMs + policy.maxSessionMs;
    return accept(
      { ...state, ended: [...state.ended, { sessionId: cmd.sessionId, classroomId: cmd.classroomId, keepUntil }] },
      type,
      'no-op',
    );
  }

  if (!classroom.member) return reject(state, type, 'NOT_ENROLLED_IN_CLASSROOM', 'el alumno no está en esta aula');
  if (alreadyEnded) return reject(state, type, 'SESSION_ENDED', 'esa sesión ya terminó');
  if (now === null) return reject(state, type, 'NO_TRUSTED_TIME', 'sin hora confiable no se aceptan bloqueos');
  const start = cmd.nbf ?? cmd.iat;
  if (cmd.exp - start > policy.maxSessionMs) return reject(state, type, 'POLICY_LIMIT', 'sesión más larga que la permitida');
  if (cmd.nbf !== undefined && cmd.nbf - cmd.iat > policy.maxPlanAheadMs) {
    return reject(state, type, 'POLICY_LIMIT', 'planificada con demasiada anticipación');
  }
  if (cmd.iat > now + policy.maxClockSkewMs) return reject(state, type, 'POLICY_LIMIT', 'iat en el futuro');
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
    if (active.classroomId !== cmd.classroomId) return reject(state, type, 'WRONG_SCOPE', 'la sesión es de otra aula');
    if (cmd.iat <= active.iat) return accept(state, type, 'no-op');
    return accept({ ...state, sessions: withEntry(state.sessions, cmd.sessionId, session) }, type, 'session-updated');
  }
  if (Object.keys(state.sessions).length >= policy.maxActiveSessions) {
    return reject(state, type, 'POLICY_LIMIT', 'demasiadas sesiones activas');
  }
  return accept({ ...state, sessions: withEntry(state.sessions, cmd.sessionId, session) }, type, 'session-started');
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

function firstAuthorizedAt(intervals: readonly (readonly [number, number])[], from: number, to: number): number | null {
  const first = clip(intervals, from, to)[0];
  return first === undefined ? null : first[0];
}

export function decide(state: DeviceState, env: Env): Decision {
  assertEnv(env);
  const clock = advanceClock(state.clock, env, state.policy);
  const reading = readClock(clock, env, state.policy);
  if (reading.now === null) {
    return { locked: false, reason: 'NO_TRUSTED_TIME', lockedUntil: null, locks: [], nextChangeAt: null, clock: reading };
  }
  const now = reading.now;
  const current: DeviceState = { ...state, clock };
  const locks: ActiveLock[] = [];
  const reasons = new Set<DecisionReason>();
  const upcoming: number[] = [];

  for (const session of Object.values(state.sessions)) {
    const classroom = getOwn(state.classrooms, session.classroomId);
    if (classroom === undefined || !classroom.member) continue;
    if (now >= session.exp) {
      reasons.add('SESSION_EXPIRED');
      continue;
    }
    const auth = authorizedIntervals(current, session.classroomId);
    if (!auth.ok) {
      reasons.add(auth.reason);
      continue;
    }
    if (session.nbf !== null && now < session.nbf) {
      reasons.add('SESSION_PENDING');
      const next = firstAuthorizedAt(auth.intervals, session.nbf, session.exp);
      if (next !== null) upcoming.push(next);
      continue;
    }
    const interval = containing(auth.intervals, now);
    if (interval === null) {
      reasons.add('OUTSIDE_AUTHORIZED_WINDOW');
      const next = firstAuthorizedAt(auth.intervals, now, session.exp);
      if (next !== null) upcoming.push(next);
      continue;
    }
    const until = Math.min(session.exp, interval[1]);
    locks.push({ classroomId: session.classroomId, sessionId: session.sessionId, until });
    upcoming.push(until);
  }

  locks.sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0));
  const locked = locks.length > 0;
  const future = upcoming.filter((t) => t > now);
  return {
    locked,
    reason: locked ? 'LOCKED' : (REASON_PRIORITY.find((r) => reasons.has(r)) ?? 'NO_SESSION'),
    lockedUntil: locked ? Math.max(...locks.map((l) => l.until)) : null,
    locks,
    nextChangeAt: future.length > 0 ? Math.min(...future) : null,
    clock: reading,
  };
}

/** Bloqueos previstos en [ahora, ahora + horizonte): sirve para armar horarios DeviceActivity en iOS. */
export function plan(state: DeviceState, env: Env, horizonMs: number): PlannedLock[] {
  assertEnv(env);
  if (!Number.isSafeInteger(horizonMs) || horizonMs <= 0) throw new TypeError('horizonte inválido');
  const clock = advanceClock(state.clock, env, state.policy);
  const { now } = readClock(clock, env, state.policy);
  if (now === null) return [];
  const current: DeviceState = { ...state, clock };
  const out: PlannedLock[] = [];
  for (const session of Object.values(state.sessions)) {
    const classroom = getOwn(state.classrooms, session.classroomId);
    if (classroom === undefined || !classroom.member) continue;
    const auth = authorizedIntervals(current, session.classroomId);
    if (!auth.ok) continue;
    const from = Math.max(now, session.nbf ?? now);
    const to = Math.min(session.exp, now + horizonMs);
    for (const [start, end] of clip(auth.intervals, from, to)) {
      out.push({ classroomId: session.classroomId, sessionId: session.sessionId, start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0));
}
