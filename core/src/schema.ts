// Validación estructural de cada carga útil. Rechaza claves desconocidas, tipos incorrectos y
// estructuras incoherentes (SCHEMA). Los topes configurables (POLICY_LIMIT) se validan en el motor.

import { MAX_INSTANT_MS } from './clock.ts';
import { parsePublicJwk } from './jwk.ts';
import type {
  ClassroomRosterPayload,
  CommandPayload,
  EcPublicJwk,
  GrantPayload,
  GuardianEntry,
  GuardianRosterPayload,
  Interval,
  RevokePayload,
  TeacherEntry,
  TimePayload,
} from './types.ts';

export type SchemaResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly detail: string };

/** Tope de version y seq: deja margen para sumar sin salir de 2⁵³ en ninguna plataforma. */
export const MAX_COUNTER = 2 ** 48;

/** IDs opacos y seudónimos. Empiezan con alfanumérico: evita "__proto__" y similares.
 *  Las expresiones deben aplicarse a la cadena completa (Kotlin matches(), Swift wholeMatch). */
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;

const MAX_GUARDIANS = 8;
const MAX_TEACHERS = 64;
const MAX_STUDENTS = 1_000;
const MAX_SCOPE = 64;

type Rec = Readonly<Record<string, unknown>>;

class SchemaError extends Error {}

function fail(detail: string): never {
  throw new SchemaError(detail);
}

function wrap<T>(fn: () => T): SchemaResult<T> {
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    if (error instanceof SchemaError) return { ok: false, detail: error.message };
    throw error;
  }
}

function asRecord(value: unknown, where: string): Rec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${where}: se esperaba un objeto`);
  return value as Rec;
}

function exactKeys(rec: Rec, where: string, required: readonly string[], optional: readonly string[] = []): void {
  for (const key of Object.keys(rec)) {
    if (!required.includes(key) && !optional.includes(key)) fail(`${where}: clave no permitida "${key}"`);
  }
  for (const key of required) {
    if (!Object.hasOwn(rec, key)) fail(`${where}: falta "${key}"`);
  }
}

function id(value: unknown, where: string): string {
  if (typeof value !== 'string' || !ID_RE.test(value)) fail(`${where}: identificador inválido`);
  return value;
}

function time(value: unknown, where: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > MAX_INSTANT_MS) {
    fail(`${where}: instante inválido`);
  }
  return value as number;
}

function positiveInt(value: unknown, where: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > MAX_COUNTER) {
    fail(`${where}: entero positivo inválido`);
  }
  return value as number;
}

function version1(rec: Rec, where: string): 1 {
  if (rec.v !== 1) fail(`${where}: versión no soportada`);
  return 1;
}

function jwk(value: unknown, where: string): EcPublicJwk {
  const parsed = parsePublicJwk(value);
  if (parsed === null) fail(`${where}: clave pública P-256 inválida`);
  return parsed;
}

function idList(value: unknown, where: string, min: number, max: number): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(`${where}: lista de ${min} a ${max} IDs`);
  const out = value.map((item, i) => id(item, `${where}[${i}]`));
  if (new Set(out).size !== out.length) fail(`${where}: IDs repetidos`);
  return out;
}

export function parseGuardianRoster(payload: unknown): SchemaResult<GuardianRosterPayload> {
  return wrap(() => {
    const rec = asRecord(payload, 'padrón');
    exactKeys(rec, 'padrón', ['v', 'schoolId', 'studentId', 'version', 'iat', 'grantPolicy', 'guardians']);
    const grantPolicy = rec.grantPolicy;
    if (grantPolicy !== 'any' && grantPolicy !== 'all') fail('padrón: grantPolicy debe ser "any" o "all"');
    if (!Array.isArray(rec.guardians) || rec.guardians.length < 1 || rec.guardians.length > MAX_GUARDIANS) {
      fail(`padrón: de 1 a ${MAX_GUARDIANS} tutores`);
    }
    const guardians: GuardianEntry[] = rec.guardians.map((item: unknown, i: number) => {
      const g = asRecord(item, `tutor[${i}]`);
      exactKeys(g, `tutor[${i}]`, ['gid', 'jwk', 'status']);
      if (g.status !== 'active' && g.status !== 'suspended') fail(`tutor[${i}]: estado inválido`);
      return { gid: id(g.gid, `tutor[${i}].gid`), jwk: jwk(g.jwk, `tutor[${i}].jwk`), status: g.status };
    });
    if (new Set(guardians.map((g) => g.gid)).size !== guardians.length) fail('padrón: gid repetido');
    if (new Set(guardians.map((g) => `${g.jwk.x}.${g.jwk.y}`)).size !== guardians.length) {
      fail('padrón: dos tutores con la misma clave');
    }
    return {
      v: version1(rec, 'padrón'),
      schoolId: id(rec.schoolId, 'padrón.schoolId'),
      studentId: id(rec.studentId, 'padrón.studentId'),
      version: positiveInt(rec.version, 'padrón.version'),
      iat: time(rec.iat, 'padrón.iat'),
      grantPolicy,
      guardians,
    };
  });
}

export function parseClassroomRoster(payload: unknown): SchemaResult<ClassroomRosterPayload> {
  return wrap(() => {
    const rec = asRecord(payload, 'aula');
    exactKeys(rec, 'aula', ['v', 'schoolId', 'classroomId', 'version', 'iat', 'teachers', 'students']);
    if (!Array.isArray(rec.teachers) || rec.teachers.length > MAX_TEACHERS) fail(`aula: hasta ${MAX_TEACHERS} docentes`);
    const teachers: TeacherEntry[] = rec.teachers.map((item: unknown, i: number) => {
      const t = asRecord(item, `docente[${i}]`);
      exactKeys(t, `docente[${i}]`, ['tid', 'jwk']);
      return { tid: id(t.tid, `docente[${i}].tid`), jwk: jwk(t.jwk, `docente[${i}].jwk`) };
    });
    if (new Set(teachers.map((t) => t.tid)).size !== teachers.length) fail('aula: tid repetido');
    if (new Set(teachers.map((t) => `${t.jwk.x}.${t.jwk.y}`)).size !== teachers.length) {
      fail('aula: dos docentes con la misma clave');
    }
    return {
      v: version1(rec, 'aula'),
      schoolId: id(rec.schoolId, 'aula.schoolId'),
      classroomId: id(rec.classroomId, 'aula.classroomId'),
      version: positiveInt(rec.version, 'aula.version'),
      iat: time(rec.iat, 'aula.iat'),
      teachers,
      students: idList(rec.students, 'aula.students', 0, MAX_STUDENTS),
    };
  });
}

function windows(value: unknown, validFrom: number, validUntil: number): Interval[] {
  if (!Array.isArray(value) || value.length < 1) fail('autorización: se requiere al menos una ventana');
  let previousEnd = -1;
  return value.map((item: unknown, i: number) => {
    if (!Array.isArray(item) || item.length !== 2) fail(`ventana[${i}]: se esperaba [inicio, fin]`);
    const start = time(item[0], `ventana[${i}].inicio`);
    const end = time(item[1], `ventana[${i}].fin`);
    if (start >= end) fail(`ventana[${i}]: inicio debe ser menor que fin`);
    // Separadas estrictamente: dos ventanas contiguas se unirían y superarían maxWindowMs.
    if (start <= previousEnd) fail(`ventana[${i}]: ventanas desordenadas, superpuestas o contiguas`);
    if (start < validFrom || end > validUntil) fail(`ventana[${i}]: fuera de la vigencia`);
    previousEnd = end;
    return [start, end] as const;
  });
}

export function parseGrant(payload: unknown): SchemaResult<GrantPayload> {
  return wrap(() => {
    const rec = asRecord(payload, 'autorización');
    exactKeys(
      rec,
      'autorización',
      ['v', 'gid', 'schoolId', 'studentId', 'seq', 'iat', 'validFrom', 'validUntil', 'windows'],
      ['classroomIds'],
    );
    const validFrom = time(rec.validFrom, 'autorización.validFrom');
    const validUntil = time(rec.validUntil, 'autorización.validUntil');
    if (validFrom >= validUntil) fail('autorización: validFrom debe ser menor que validUntil');
    const base = {
      v: version1(rec, 'autorización'),
      gid: id(rec.gid, 'autorización.gid'),
      schoolId: id(rec.schoolId, 'autorización.schoolId'),
      studentId: id(rec.studentId, 'autorización.studentId'),
      seq: positiveInt(rec.seq, 'autorización.seq'),
      iat: time(rec.iat, 'autorización.iat'),
      validFrom,
      validUntil,
      windows: windows(rec.windows, validFrom, validUntil),
    };
    return Object.hasOwn(rec, 'classroomIds')
      ? { ...base, classroomIds: idList(rec.classroomIds, 'autorización.classroomIds', 1, MAX_SCOPE) }
      : base;
  });
}

export function parseRevoke(payload: unknown): SchemaResult<RevokePayload> {
  return wrap(() => {
    const rec = asRecord(payload, 'revocación');
    exactKeys(rec, 'revocación', ['v', 'gid', 'schoolId', 'studentId', 'seq', 'iat']);
    return {
      v: version1(rec, 'revocación'),
      gid: id(rec.gid, 'revocación.gid'),
      schoolId: id(rec.schoolId, 'revocación.schoolId'),
      studentId: id(rec.studentId, 'revocación.studentId'),
      seq: positiveInt(rec.seq, 'revocación.seq'),
      iat: time(rec.iat, 'revocación.iat'),
    };
  });
}

export function parseCommand(payload: unknown): SchemaResult<CommandPayload> {
  return wrap(() => {
    const rec = asRecord(payload, 'orden');
    const common = ['v', 'cmdId', 'schoolId', 'classroomId', 'tid', 'action', 'sessionId', 'iat'];
    if (rec.action === 'lock') {
      exactKeys(rec, 'orden', [...common, 'exp'], ['nbf']);
      const iat = time(rec.iat, 'orden.iat');
      const exp = time(rec.exp, 'orden.exp');
      const nbf = Object.hasOwn(rec, 'nbf') ? time(rec.nbf, 'orden.nbf') : undefined;
      const start = nbf ?? iat;
      if (exp <= start) fail('orden: exp debe ser posterior al inicio');
      if (nbf !== undefined && nbf < iat) fail('orden: nbf no puede ser anterior a iat');
      const base = {
        v: version1(rec, 'orden'),
        cmdId: id(rec.cmdId, 'orden.cmdId'),
        schoolId: id(rec.schoolId, 'orden.schoolId'),
        classroomId: id(rec.classroomId, 'orden.classroomId'),
        tid: id(rec.tid, 'orden.tid'),
        action: 'lock' as const,
        sessionId: id(rec.sessionId, 'orden.sessionId'),
        iat,
        exp,
      };
      return nbf === undefined ? base : { ...base, nbf };
    }
    if (rec.action === 'unlock') {
      exactKeys(rec, 'orden', common);
      return {
        v: version1(rec, 'orden'),
        cmdId: id(rec.cmdId, 'orden.cmdId'),
        schoolId: id(rec.schoolId, 'orden.schoolId'),
        classroomId: id(rec.classroomId, 'orden.classroomId'),
        tid: id(rec.tid, 'orden.tid'),
        action: 'unlock' as const,
        sessionId: id(rec.sessionId, 'orden.sessionId'),
        iat: time(rec.iat, 'orden.iat'),
      };
    }
    return fail('orden: action debe ser "lock" o "unlock"');
  });
}

export function parseTime(payload: unknown): SchemaResult<TimePayload> {
  return wrap(() => {
    const rec = asRecord(payload, 'hora');
    exactKeys(rec, 'hora', ['v', 't'], ['nonce']);
    const base = { v: version1(rec, 'hora'), t: time(rec.t, 'hora.t') };
    if (!Object.hasOwn(rec, 'nonce')) return base;
    if (typeof rec.nonce !== 'string' || !NONCE_RE.test(rec.nonce)) fail('hora: nonce inválido');
    return { ...base, nonce: rec.nonce };
  });
}
