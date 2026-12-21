import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  generateP256KeyPair,
  loadP256KeyPair,
  signClassroomRoster,
  signGuardianRoster,
  type KeyPairRecord,
} from './keys.ts';
import { migrate } from './migrate.ts';
import { open, seal, type Secrets } from './crypto/secrets.ts';
import { studentPseudonym } from './crypto/pseudonym.ts';
import { b64uEncode } from '../../core/src/base64url.ts';
import {
  computeAuditEntryHash,
  GENESIS_HASH,
  hashPayload,
  type AuditEntry,
  type AuditInput,
  type AuditVerification,
} from './audit.ts';
import type {
  ClassroomRosterPayload,
  EcPublicJwk,
  GuardianRosterPayload,
} from '../../core/src/types.ts';

/** Hash SHA-256 en base64url de un secreto aleatorio (tickets, sesiones): la base nunca guarda el valor. */
export function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

export type OperatorRole = 'guardian' | 'teacher' | 'admin';

export interface StudentRecord {
  readonly studentId: string;
  readonly schoolId: string;
  readonly deviceKid: string | null;
  readonly deviceKey: EcPublicJwk | null;
}

export interface OperatorSession {
  readonly role: OperatorRole;
  readonly schoolId: string;
  /** studentId para un tutor, classroomId para un docente, schoolId para un administrador de escuela. */
  readonly scopeId: string;
  /** gid, tid o adminId. */
  readonly subjectId: string;
  readonly expiresAt: number;
}

export type EnrollResult =
  | { readonly ok: true; readonly previousKid: string | null }
  | { readonly ok: false; readonly error: 'TICKET_INVALID' | 'DEVICE_KEY_IN_USE' };

export interface AckRecord {
  readonly locked: boolean;
  readonly reason: string;
  readonly lockedUntil: number | null;
  readonly quality: string;
}

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

const ENROLLMENT_TICKET_TTL_MS = 15 * 60 * 1000;
const OPERATOR_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_GUARDIANS = 8;
const MAX_TEACHERS = 64;
const MAX_STUDENTS = 1_000;

export class Database {
  private db: DatabaseSync;
  private secrets: Secrets;

  constructor(path: string, secrets: Secrets) {
    if (path !== ':memory:') {
      const dir = dirname(path);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    }
    this.secrets = secrets;
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    if (path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    migrate(this.db, secrets);
  }

  close() {
    this.db.close();
  }

  /** Solo para pruebas e inspección: nombres de columnas por tabla. */
  schema(): Record<string, string[]> {
    const tables = this.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all() as Array<{ name: string }>;
    const out: Record<string, string[]> = {};
    for (const { name } of tables) {
      const cols = this.db.prepare(`PRAGMA table_info(${JSON.stringify(name)})`).all() as Array<{ name: string }>;
      out[name] = cols.map((c) => c.name);
    }
    return out;
  }

  // --- ESCUELAS ---
  createSchool(id: string, name: string): { id: string; name: string; schoolKey: EcPublicJwk; timeKey: EcPublicJwk } {
    const existing = this.getSchool(id);
    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        schoolKey: existing.schoolKeyRecord.publicJwk,
        timeKey: existing.timeKeyRecord.publicJwk,
      };
    }
    const schoolKeyPair = generateP256KeyPair();
    const timeKeyPair = generateP256KeyPair();
    this.db
      .prepare(`
        INSERT INTO schools (id, name, school_key_private, school_key_public, time_key_private, time_key_public, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        name,
        seal(this.secrets, schoolKeyPair.privateJwkJson, `school-key:${id}`),
        schoolKeyPair.publicJwkJson,
        seal(this.secrets, timeKeyPair.privateJwkJson, `time-key:${id}`),
        timeKeyPair.publicJwkJson,
        Date.now(),
      );
    return { id, name, schoolKey: schoolKeyPair.publicJwk, timeKey: timeKeyPair.publicJwk };
  }

  getSchool(id: string): { id: string; name: string; schoolKeyRecord: KeyPairRecord; timeKeyRecord: KeyPairRecord } | null {
    const row = this.db.prepare(`SELECT * FROM schools WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      name: row.name as string,
      schoolKeyRecord: loadP256KeyPair(open(this.secrets, row.school_key_private as string, `school-key:${id}`)),
      timeKeyRecord: loadP256KeyPair(open(this.secrets, row.time_key_private as string, `time-key:${id}`)),
    };
  }

  listSchools(): Array<{ id: string; name: string }> {
    return this.db.prepare(`SELECT id, name FROM schools ORDER BY id ASC`).all() as unknown as Array<{ id: string; name: string }>;
  }

  // --- ALUMNOS ---
  /**
   * Alta de un alumno a partir del ID interno de la escuela. Devuelve el seudónimo; el ID interno no
   * se guarda. Idempotente: el mismo ID interno da el mismo alumno.
   */
  createStudent(schoolId: string, internalId: string): StudentRecord {
    if (!this.getSchool(schoolId)) throw new NotFoundError(`Escuela no encontrada: ${schoolId}`);
    const studentId = studentPseudonym(this.secrets, schoolId, internalId);
    const existing = this.getStudent(schoolId, studentId);
    if (existing) return existing;
    this.db
      .prepare(`INSERT INTO students (student_id, school_id, created_at) VALUES (?, ?, ?)`)
      .run(studentId, schoolId, Date.now());
    this.refreshGuardianRoster(schoolId, studentId);
    return { studentId, schoolId, deviceKid: null, deviceKey: null };
  }

  private toStudent(row: Record<string, unknown> | undefined): StudentRecord | null {
    if (!row) return null;
    return {
      studentId: row.student_id as string,
      schoolId: row.school_id as string,
      deviceKid: (row.device_key_kid as string | null) ?? null,
      deviceKey: row.device_key_jwk ? (JSON.parse(row.device_key_jwk as string) as EcPublicJwk) : null,
    };
  }

  getStudent(schoolId: string, studentId: string): StudentRecord | null {
    return this.toStudent(
      this.db.prepare(`SELECT * FROM students WHERE school_id = ? AND student_id = ?`).get(schoolId, studentId) as
        | Record<string, unknown>
        | undefined,
    );
  }

  getStudentByDeviceKid(kid: string): StudentRecord | null {
    return this.toStudent(
      this.db.prepare(`SELECT * FROM students WHERE device_key_kid = ?`).get(kid) as Record<string, unknown> | undefined,
    );
  }

  listStudents(schoolId: string): Array<{ studentId: string; deviceEnrolled: boolean }> {
    const rows = this.db
      .prepare(`SELECT student_id, device_key_kid FROM students WHERE school_id = ? ORDER BY student_id ASC`)
      .all(schoolId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ studentId: r.student_id as string, deviceEnrolled: r.device_key_kid !== null }));
  }

  // --- ENROLAMIENTO DEL DISPOSITIVO ---
  /** Emite un ticket de un solo uso para el QR presencial. Invalida los tickets anteriores del alumno. */
  issueEnrollmentTicket(schoolId: string, studentId: string): { ticket: string; expiresAt: number } {
    if (!this.getStudent(schoolId, studentId)) throw new NotFoundError(`Alumno no encontrado: ${studentId}`);
    const ticket = b64uEncode(randomBytes(24));
    const now = Date.now();
    const expiresAt = now + ENROLLMENT_TICKET_TTL_MS;
    this.db.prepare(`DELETE FROM enrollment_tickets WHERE expires_at <= ? AND used_at IS NULL`).run(now);
    this.db.prepare(`DELETE FROM enrollment_tickets WHERE school_id = ? AND student_id = ? AND used_at IS NULL`).run(schoolId, studentId);
    this.db
      .prepare(`INSERT INTO enrollment_tickets (ticket_hash, school_id, student_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(hashSecret(ticket), schoolId, studentId, expiresAt, now);
    return { ticket, expiresAt };
  }

  /**
   * Consume el ticket y fija la clave del dispositivo. Si el alumno tenía otro teléfono, su clave queda
   * reemplazada (revocada): un alumno tiene un solo dispositivo.
   */
  enrollDevice(schoolId: string, studentId: string, ticket: string, deviceKid: string, deviceKey: EcPublicJwk): EnrollResult {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(`SELECT school_id, student_id, expires_at, used_at FROM enrollment_tickets WHERE ticket_hash = ?`)
        .get(hashSecret(ticket)) as Record<string, unknown> | undefined;
      if (!row || row.school_id !== schoolId || row.student_id !== studentId || row.used_at !== null || (row.expires_at as number) <= now) {
        this.db.exec('ROLLBACK');
        return { ok: false, error: 'TICKET_INVALID' };
      }
      const owner = this.getStudentByDeviceKid(deviceKid);
      if (owner && !(owner.schoolId === schoolId && owner.studentId === studentId)) {
        this.db.exec('ROLLBACK');
        return { ok: false, error: 'DEVICE_KEY_IN_USE' };
      }
      const previousKid = this.getStudent(schoolId, studentId)?.deviceKid ?? null;
      this.db.prepare(`UPDATE enrollment_tickets SET used_at = ? WHERE ticket_hash = ?`).run(now, hashSecret(ticket));
      this.db
        .prepare(`UPDATE students SET device_key_kid = ?, device_key_jwk = ?, device_enrolled_at = ? WHERE school_id = ? AND student_id = ?`)
        .run(deviceKid, JSON.stringify(deviceKey), now, schoolId, studentId);
      this.db.prepare(`DELETE FROM device_acks WHERE school_id = ? AND student_id = ?`).run(schoolId, studentId);
      this.db.exec('COMMIT');
      return { ok: true, previousKid: previousKid !== deviceKid ? previousKid : null };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // --- TUTORES Y PADRÓN ---
  setGuardian(schoolId: string, studentId: string, gid: string, publicJwk: EcPublicJwk, status: 'active' | 'suspended' = 'active') {
    if (!this.getStudent(schoolId, studentId)) throw new NotFoundError(`Alumno no encontrado: ${studentId}`);
    const existing = this.db
      .prepare(`SELECT gid, public_jwk FROM guardians WHERE school_id = ? AND student_id = ?`)
      .all(schoolId, studentId) as Array<{ gid: string; public_jwk: string }>;
    const hasGid = existing.some((r) => r.gid === gid);
    if (!hasGid && existing.length >= MAX_GUARDIANS) {
      throw new ConflictError(`Un alumno no puede tener más de ${MAX_GUARDIANS} tutores`);
    }
    const keyFp = `${publicJwk.x}.${publicJwk.y}`;
    for (const row of existing) {
      if (row.gid === gid) continue;
      const other = JSON.parse(row.public_jwk) as EcPublicJwk;
      if (`${other.x}.${other.y}` === keyFp) {
        throw new ConflictError('Otro tutor del mismo alumno ya usa esa clave pública');
      }
    }
    this.db
      .prepare(`
        INSERT INTO guardians (gid, school_id, student_id, public_jwk, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(school_id, student_id, gid) DO UPDATE SET
          public_jwk = excluded.public_jwk,
          status = excluded.status
      `)
      .run(gid, schoolId, studentId, JSON.stringify(publicJwk), status, Date.now());
    return this.refreshGuardianRoster(schoolId, studentId);
  }

  getGuardianKey(schoolId: string, studentId: string, gid: string): EcPublicJwk | null {
    const row = this.db
      .prepare(`SELECT public_jwk FROM guardians WHERE school_id = ? AND student_id = ? AND gid = ?`)
      .get(schoolId, studentId, gid) as Record<string, unknown> | undefined;
    return row ? (JSON.parse(row.public_jwk as string) as EcPublicJwk) : null;
  }

  refreshGuardianRoster(schoolId: string, studentId: string): string {
    const school = this.getSchool(schoolId);
    if (!school) throw new NotFoundError(`Escuela no encontrada: ${schoolId}`);
    const existing = this.db
      .prepare(`SELECT version, grant_policy FROM guardian_rosters WHERE school_id = ? AND student_id = ?`)
      .get(schoolId, studentId) as Record<string, unknown> | undefined;
    const nextVersion = existing ? (existing.version as number) + 1 : 1;
    const policy = (existing?.grant_policy as 'any' | 'all') ?? 'any';
    const guardianRows = this.db
      .prepare(`SELECT gid, public_jwk, status FROM guardians WHERE school_id = ? AND student_id = ? ORDER BY gid ASC`)
      .all(schoolId, studentId) as Array<Record<string, unknown>>;
    const payload: GuardianRosterPayload = {
      v: 1,
      schoolId,
      studentId,
      version: nextVersion,
      iat: Date.now(),
      grantPolicy: policy,
      guardians: guardianRows.map((r) => ({
        gid: r.gid as string,
        jwk: JSON.parse(r.public_jwk as string) as EcPublicJwk,
        status: r.status as 'active' | 'suspended',
      })),
    };
    const signedJws = signGuardianRoster(school.schoolKeyRecord, payload);
    this.db
      .prepare(`
        INSERT INTO guardian_rosters (school_id, student_id, version, grant_policy, signed_jws, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(school_id, student_id) DO UPDATE SET
          version = excluded.version,
          signed_jws = excluded.signed_jws,
          updated_at = excluded.updated_at
      `)
      .run(schoolId, studentId, nextVersion, policy, signedJws, Date.now());
    return signedJws;
  }

  getGuardianRoster(schoolId: string, studentId: string): string | null {
    const row = this.db
      .prepare(`SELECT signed_jws FROM guardian_rosters WHERE school_id = ? AND student_id = ?`)
      .get(schoolId, studentId) as Record<string, unknown> | undefined;
    return (row?.signed_jws as string) ?? null;
  }

  // --- AULAS Y PADRÓN ---
  createClassroom(schoolId: string, classroomId: string, name: string) {
    const school = this.getSchool(schoolId);
    if (!school) throw new NotFoundError(`Escuela no encontrada: ${schoolId}`);
    if (this.db.prepare(`SELECT 1 FROM classrooms WHERE school_id = ? AND classroom_id = ?`).get(schoolId, classroomId)) {
      return this.getClassroomRoster(schoolId, classroomId);
    }
    const payload: ClassroomRosterPayload = { v: 1, schoolId, classroomId, version: 1, iat: Date.now(), teachers: [], students: [] };
    const signedJws = signClassroomRoster(school.schoolKeyRecord, payload);
    const now = Date.now();
    this.db
      .prepare(`INSERT INTO classrooms (classroom_id, school_id, name, version, signed_jws, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)`)
      .run(classroomId, schoolId, name, signedJws, now, now);
    return signedJws;
  }

  private requireClassroom(schoolId: string, classroomId: string) {
    if (!this.db.prepare(`SELECT 1 FROM classrooms WHERE school_id = ? AND classroom_id = ?`).get(schoolId, classroomId)) {
      throw new NotFoundError(`Aula no encontrada: ${classroomId}`);
    }
  }

  addClassroomTeacher(schoolId: string, classroomId: string, tid: string, publicJwk: EcPublicJwk) {
    this.requireClassroom(schoolId, classroomId);
    const existing = this.db
      .prepare(`SELECT tid, public_jwk FROM classroom_teachers WHERE school_id = ? AND classroom_id = ?`)
      .all(schoolId, classroomId) as Array<{ tid: string; public_jwk: string }>;
    const hasTid = existing.some((r) => r.tid === tid);
    if (!hasTid && existing.length >= MAX_TEACHERS) {
      throw new ConflictError(`Un aula no puede tener más de ${MAX_TEACHERS} docentes`);
    }
    const keyFp = `${publicJwk.x}.${publicJwk.y}`;
    for (const row of existing) {
      if (row.tid === tid) continue;
      const other = JSON.parse(row.public_jwk) as EcPublicJwk;
      if (`${other.x}.${other.y}` === keyFp) {
        throw new ConflictError('Otro docente de la misma aula ya usa esa clave pública');
      }
    }
    this.db
      .prepare(`
        INSERT INTO classroom_teachers (classroom_id, school_id, tid, public_jwk)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(school_id, classroom_id, tid) DO UPDATE SET public_jwk = excluded.public_jwk
      `)
      .run(classroomId, schoolId, tid, JSON.stringify(publicJwk));
    return this.refreshClassroomRoster(schoolId, classroomId);
  }

  getTeacherKey(schoolId: string, classroomId: string, tid: string): EcPublicJwk | null {
    const row = this.db
      .prepare(`SELECT public_jwk FROM classroom_teachers WHERE school_id = ? AND classroom_id = ? AND tid = ?`)
      .get(schoolId, classroomId, tid) as Record<string, unknown> | undefined;
    return row ? (JSON.parse(row.public_jwk as string) as EcPublicJwk) : null;
  }

  addClassroomStudent(schoolId: string, classroomId: string, studentId: string) {
    this.requireClassroom(schoolId, classroomId);
    if (!this.getStudent(schoolId, studentId)) throw new NotFoundError(`Alumno no encontrado: ${studentId}`);
    const already = this.db
      .prepare(`SELECT 1 FROM classroom_students WHERE school_id = ? AND classroom_id = ? AND student_id = ?`)
      .get(schoolId, classroomId, studentId);
    if (!already) {
      const count = (
        this.db
          .prepare(`SELECT COUNT(*) AS n FROM classroom_students WHERE school_id = ? AND classroom_id = ?`)
          .get(schoolId, classroomId) as { n: number }
      ).n;
      if (count >= MAX_STUDENTS) {
        throw new ConflictError(`Un aula no puede tener más de ${MAX_STUDENTS} alumnos`);
      }
      this.db
        .prepare(`INSERT INTO classroom_students (classroom_id, school_id, student_id) VALUES (?, ?, ?)`)
        .run(classroomId, schoolId, studentId);
    }
    return this.refreshClassroomRoster(schoolId, classroomId);
  }

  refreshClassroomRoster(schoolId: string, classroomId: string): string {
    const school = this.getSchool(schoolId);
    if (!school) throw new NotFoundError(`Escuela no encontrada: ${schoolId}`);
    const cls = this.db
      .prepare(`SELECT version FROM classrooms WHERE school_id = ? AND classroom_id = ?`)
      .get(schoolId, classroomId) as Record<string, unknown> | undefined;
    if (!cls) throw new NotFoundError(`Aula no encontrada: ${classroomId}`);
    const nextVersion = (cls.version as number) + 1;
    const teacherRows = this.db
      .prepare(`SELECT tid, public_jwk FROM classroom_teachers WHERE school_id = ? AND classroom_id = ? ORDER BY tid ASC`)
      .all(schoolId, classroomId) as Array<Record<string, unknown>>;
    const studentRows = this.db
      .prepare(`SELECT student_id FROM classroom_students WHERE school_id = ? AND classroom_id = ? ORDER BY student_id ASC`)
      .all(schoolId, classroomId) as Array<Record<string, unknown>>;
    const payload: ClassroomRosterPayload = {
      v: 1,
      schoolId,
      classroomId,
      version: nextVersion,
      iat: Date.now(),
      teachers: teacherRows.map((r) => ({ tid: r.tid as string, jwk: JSON.parse(r.public_jwk as string) as EcPublicJwk })),
      students: studentRows.map((r) => r.student_id as string),
    };
    const signedJws = signClassroomRoster(school.schoolKeyRecord, payload);
    this.db
      .prepare(`UPDATE classrooms SET version = ?, signed_jws = ?, updated_at = ? WHERE school_id = ? AND classroom_id = ?`)
      .run(nextVersion, signedJws, Date.now(), schoolId, classroomId);
    return signedJws;
  }

  getClassroomRoster(schoolId: string, classroomId: string): string | null {
    const row = this.db
      .prepare(`SELECT signed_jws FROM classrooms WHERE school_id = ? AND classroom_id = ?`)
      .get(schoolId, classroomId) as Record<string, unknown> | undefined;
    return (row?.signed_jws as string) ?? null;
  }

  listClassrooms(schoolId: string) {
    return this.db
      .prepare(`SELECT classroom_id, name, version FROM classrooms WHERE school_id = ? ORDER BY classroom_id ASC`)
      .all(schoolId) as Array<{ classroom_id: string; name: string; version: number }>;
  }

  getClassroomsForStudent(schoolId: string, studentId: string): string[] {
    const rows = this.db
      .prepare(`SELECT classroom_id FROM classroom_students WHERE school_id = ? AND student_id = ?`)
      .all(schoolId, studentId) as Array<Record<string, unknown>>;
    return rows.map((r) => r.classroom_id as string);
  }

  getStudentsForClassroom(schoolId: string, classroomId: string): string[] {
    const rows = this.db
      .prepare(`SELECT student_id FROM classroom_students WHERE school_id = ? AND classroom_id = ?`)
      .all(schoolId, classroomId) as Array<Record<string, unknown>>;
    return rows.map((r) => r.student_id as string);
  }

  // --- DECLARACIONES DE TUTORES ---
  saveGuardianStatement(schoolId: string, studentId: string, gid: string, seq: number, kind: 'grant' | 'revoke', signedJws: string): boolean {
    const res = this.db
      .prepare(`
        INSERT INTO guardian_statements (gid, student_id, school_id, seq, kind, signed_jws, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(school_id, student_id, gid) DO UPDATE SET
          seq = excluded.seq,
          kind = excluded.kind,
          signed_jws = excluded.signed_jws,
          updated_at = excluded.updated_at
        WHERE excluded.seq > guardian_statements.seq
          OR (excluded.seq = guardian_statements.seq AND excluded.kind = 'revoke' AND guardian_statements.kind = 'grant')
          OR (excluded.seq = guardian_statements.seq AND excluded.kind = guardian_statements.kind AND excluded.signed_jws = guardian_statements.signed_jws)
      `)
      .run(gid, studentId, schoolId, seq, kind, signedJws, Date.now());
    return Number(res.changes) > 0;
  }

  getGuardianStatementsForStudent(schoolId: string, studentId: string): string[] {
    const rows = this.db
      .prepare(`SELECT signed_jws FROM guardian_statements WHERE school_id = ? AND student_id = ?`)
      .all(schoolId, studentId) as Array<Record<string, unknown>>;
    return rows.map((r) => r.signed_jws as string);
  }

  // --- ÓRDENES DEL DOCENTE ---
  saveCommand(cmdId: string, schoolId: string, classroomId: string, sessionId: string, action: 'lock' | 'unlock', signedJws: string, iat: number, exp?: number) {
    const existing = this.db
      .prepare(`SELECT signed_jws FROM commands WHERE cmd_id = ?`)
      .get(cmdId) as { signed_jws: string } | undefined;
    if (existing) {
      if (existing.signed_jws !== signedJws) {
        throw new ConflictError('cmdId ya existe con un contenido distinto');
      }
      return;
    }
    this.db
      .prepare(`
        INSERT INTO commands (cmd_id, school_id, classroom_id, session_id, action, signed_jws, iat, exp, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(cmdId, schoolId, classroomId, sessionId, action, signedJws, iat, exp ?? null, Date.now());
  }

  getActiveCommandsForClassroom(schoolId: string, classroomId: string): string[] {
    const cutoff = Date.now() - 8 * 3600 * 1000;
    const rows = this.db
      .prepare(`SELECT signed_jws FROM commands WHERE school_id = ? AND classroom_id = ? AND created_at >= ? ORDER BY iat ASC`)
      .all(schoolId, classroomId, cutoff) as Array<Record<string, unknown>>;
    return rows.map((r) => r.signed_jws as string);
  }

  // --- ADMINISTRADORES DE ESCUELA ---
  setSchoolAdmin(schoolId: string, adminId: string, publicJwk: EcPublicJwk, status: 'active' | 'suspended' = 'active') {
    if (!this.getSchool(schoolId)) throw new NotFoundError(`Escuela no encontrada: ${schoolId}`);
    const existing = this.db
      .prepare(`SELECT admin_id, public_jwk FROM school_admins WHERE school_id = ?`)
      .all(schoolId) as Array<{ admin_id: string; public_jwk: string }>;
    const keyFp = `${publicJwk.x}.${publicJwk.y}`;
    for (const row of existing) {
      if (row.admin_id === adminId) continue;
      const other = JSON.parse(row.public_jwk) as EcPublicJwk;
      if (`${other.x}.${other.y}` === keyFp) {
        throw new ConflictError('Otro administrador de la misma escuela ya usa esa clave pública');
      }
    }
    this.db
      .prepare(`
        INSERT INTO school_admins (school_id, admin_id, public_jwk, status, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(school_id, admin_id) DO UPDATE SET
          public_jwk = excluded.public_jwk,
          status = excluded.status
      `)
      .run(schoolId, adminId, JSON.stringify(publicJwk), status, Date.now());
  }

  getSchoolAdminKey(schoolId: string, adminId: string): EcPublicJwk | null {
    const row = this.db
      .prepare(`SELECT public_jwk, status FROM school_admins WHERE school_id = ? AND admin_id = ?`)
      .get(schoolId, adminId) as { public_jwk: string; status: string } | undefined;
    if (!row || row.status !== 'active') return null;
    return JSON.parse(row.public_jwk) as EcPublicJwk;
  }

  listSchoolAdmins(schoolId: string): Array<{ adminId: string; status: 'active' | 'suspended'; publicJwk: EcPublicJwk; createdAt: number }> {
    const rows = this.db
      .prepare(`SELECT admin_id, public_jwk, status, created_at FROM school_admins WHERE school_id = ? ORDER BY admin_id ASC`)
      .all(schoolId) as Array<{ admin_id: string; public_jwk: string; status: 'active' | 'suspended'; created_at: number }>;
    return rows.map((r) => ({
      adminId: r.admin_id,
      status: r.status,
      publicJwk: JSON.parse(r.public_jwk) as EcPublicJwk,
      createdAt: r.created_at,
    }));
  }

  // --- SESIONES DE TUTORES, DOCENTES Y ADMINISTRADORES ---
  createOperatorSession(role: OperatorRole, schoolId: string, scopeId: string, subjectId: string): { token: string; expiresAt: number } {
    const token = b64uEncode(randomBytes(32));
    const now = Date.now();
    const expiresAt = now + OPERATOR_SESSION_TTL_MS;
    this.db.prepare(`DELETE FROM operator_sessions WHERE expires_at <= ?`).run(now);
    this.db
      .prepare(`INSERT INTO operator_sessions (token_hash, role, school_id, scope_id, subject_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(hashSecret(token), role, schoolId, scopeId, subjectId, expiresAt, now);
    return { token, expiresAt };
  }

  getOperatorSession(token: string): OperatorSession | null {
    const row = this.db
      .prepare(`SELECT role, school_id, scope_id, subject_id, expires_at FROM operator_sessions WHERE token_hash = ?`)
      .get(hashSecret(token)) as Record<string, unknown> | undefined;
    if (!row || (row.expires_at as number) <= Date.now()) return null;
    return {
      role: row.role as OperatorRole,
      schoolId: row.school_id as string,
      scopeId: row.scope_id as string,
      subjectId: row.subject_id as string,
      expiresAt: row.expires_at as number,
    };
  }

  // --- AUDITORÍA ENCADENADA ---
  appendAudit(input: AuditInput): AuditEntry {
    const createdAt = input.createdAt ?? Date.now();
    const targetId = input.targetId ?? null;
    const payloadHash = hashPayload(input.payload ?? null);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prev = this.db.prepare(`SELECT entry_hash FROM audit_log ORDER BY seq DESC LIMIT 1`).get() as { entry_hash: string } | undefined;
      const prevHash = prev?.entry_hash ?? GENESIS_HASH;
      const res = this.db
        .prepare(`
          INSERT INTO audit_log (school_id, actor_role, actor_id, action, target_id, payload_hash, prev_hash, entry_hash, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(input.schoolId, input.actorRole, input.actorId, input.action, targetId, payloadHash, prevHash, '', createdAt);
      const seq = Number(res.lastInsertRowid);
      const entryHash = computeAuditEntryHash({
        seq,
        schoolId: input.schoolId,
        actorRole: input.actorRole,
        actorId: input.actorId,
        action: input.action,
        targetId,
        payloadHash,
        prevHash,
        createdAt,
      });
      this.db.prepare(`UPDATE audit_log SET entry_hash = ? WHERE seq = ?`).run(entryHash, seq);
      this.db.exec('COMMIT');
      return {
        seq,
        schoolId: input.schoolId,
        actorRole: input.actorRole,
        actorId: input.actorId,
        action: input.action,
        targetId,
        payloadHash,
        prevHash,
        entryHash,
        createdAt,
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private toAuditEntry(r: Record<string, unknown>): AuditEntry {
    return {
      seq: r.seq as number,
      schoolId: r.school_id as string,
      actorRole: r.actor_role as string,
      actorId: r.actor_id as string,
      action: r.action as string,
      targetId: (r.target_id as string | null) ?? null,
      payloadHash: r.payload_hash as string,
      prevHash: r.prev_hash as string,
      entryHash: r.entry_hash as string,
      createdAt: r.created_at as number,
    };
  }

  listAudit(schoolId: string, limit = 100): AuditEntry[] {
    const clamped = Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.trunc(limit))) : 100;
    const rows = this.db
      .prepare(`
        SELECT seq, school_id, actor_role, actor_id, action, target_id, payload_hash, prev_hash, entry_hash, created_at
        FROM audit_log
        WHERE school_id = ?
        ORDER BY seq DESC
        LIMIT ?
      `)
      .all(schoolId, clamped) as Array<Record<string, unknown>>;
    return rows.map((r) => this.toAuditEntry(r));
  }

  verifyAuditChain(): AuditVerification {
    const rows = this.db
      .prepare(`
        SELECT seq, school_id, actor_role, actor_id, action, target_id, payload_hash, prev_hash, entry_hash, created_at
        FROM audit_log
        ORDER BY seq ASC
      `)
      .all() as Array<Record<string, unknown>>;
    let expectedPrev = GENESIS_HASH;
    for (const row of rows) {
      const entry = this.toAuditEntry(row);
      const recomputed = computeAuditEntryHash({
        seq: entry.seq,
        schoolId: entry.schoolId,
        actorRole: entry.actorRole,
        actorId: entry.actorId,
        action: entry.action,
        targetId: entry.targetId,
        payloadHash: entry.payloadHash,
        prevHash: entry.prevHash,
        createdAt: entry.createdAt,
      });
      if (entry.prevHash !== expectedPrev || entry.entryHash !== recomputed) {
        return { valid: false, total: rows.length, brokenAtSeq: entry.seq };
      }
      expectedPrev = entry.entryHash;
    }
    return { valid: true, total: rows.length, brokenAtSeq: null };
  }

  // --- SALUD Y SESIONES DE BLOQUEO ---
  healthCheck(): { ok: boolean; schemaVersion: number } {
    try {
      const ping = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      const ver = this.db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
      return { ok: ping?.ok === 1, schemaVersion: ver?.user_version ?? 0 };
    } catch {
      return { ok: false, schemaVersion: 0 };
    }
  }

  hasActiveLockSession(schoolId: string, classroomId: string, now = Date.now()): boolean {
    const row = this.db
      .prepare(`
        SELECT 1
        FROM commands l
        WHERE l.school_id = ?
          AND l.classroom_id = ?
          AND l.action = 'lock'
          AND l.exp IS NOT NULL
          AND l.exp > ?
          AND NOT EXISTS (
            SELECT 1
            FROM commands u
            WHERE u.school_id = l.school_id
              AND u.classroom_id = l.classroom_id
              AND u.session_id = l.session_id
              AND u.action = 'unlock'
              AND u.iat >= l.iat
          )
        LIMIT 1
      `)
      .get(schoolId, classroomId, now);
    return Boolean(row);
  }

  // --- ACUSES ---
  saveAck(schoolId: string, studentId: string, ack: AckRecord) {
    this.db
      .prepare(`
        INSERT INTO device_acks (school_id, student_id, locked, reason, locked_until, quality, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(school_id, student_id) DO UPDATE SET
          locked = excluded.locked,
          reason = excluded.reason,
          locked_until = excluded.locked_until,
          quality = excluded.quality,
          updated_at = excluded.updated_at
      `)
      .run(schoolId, studentId, ack.locked ? 1 : 0, ack.reason, ack.lockedUntil, ack.quality, Date.now());
  }

  getClassroomAcks(schoolId: string, classroomId: string) {
    const rows = this.db
      .prepare(`
        SELECT s.student_id, s.device_key_kid, a.locked, a.reason, a.locked_until, a.quality, a.updated_at
        FROM classroom_students cs
        JOIN students s ON s.student_id = cs.student_id AND s.school_id = cs.school_id
        LEFT JOIN device_acks a ON a.student_id = s.student_id AND a.school_id = s.school_id
        WHERE cs.school_id = ? AND cs.classroom_id = ?
        ORDER BY s.student_id ASC
      `)
      .all(schoolId, classroomId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      studentId: r.student_id as string,
      deviceEnrolled: r.device_key_kid !== null,
      locked: r.locked === null ? null : r.locked === 1,
      reason: (r.reason as string | null) ?? null,
      lockedUntil: (r.locked_until as number | null) ?? null,
      quality: (r.quality as string | null) ?? null,
      updatedAt: (r.updated_at as number | null) ?? null,
    }));
  }
}
