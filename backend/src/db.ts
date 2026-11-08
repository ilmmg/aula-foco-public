import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  generateP256KeyPair,
  loadP256KeyPair,
  signClassroomRoster,
  signGuardianRoster,
  type KeyPairRecord,
} from './keys.ts';
import type {
  EcPublicJwk,
  GuardianRosterPayload,
  ClassroomRosterPayload,
} from '../../core/src/types.ts';

const DB_PATH = resolve(process.env.DB_PATH ?? './data/aulafoco.db');

export class Database {
  private db: DatabaseSync;

  constructor(path: string = DB_PATH) {
    const dir = dirname(path);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schools (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        school_key_private TEXT NOT NULL,
        school_key_public TEXT NOT NULL,
        time_key_private TEXT NOT NULL,
        time_key_public TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        student_id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id),
        name TEXT NOT NULL,
        device_id TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS guardians (
        gid TEXT NOT NULL,
        school_id TEXT NOT NULL REFERENCES schools(id),
        student_id TEXT NOT NULL REFERENCES students(student_id),
        name TEXT NOT NULL,
        public_jwk TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('active', 'suspended')),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (school_id, student_id, gid)
      );

      CREATE TABLE IF NOT EXISTS guardian_rosters (
        school_id TEXT NOT NULL,
        student_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        grant_policy TEXT NOT NULL DEFAULT 'any' CHECK(grant_policy IN ('any', 'all')),
        signed_jws TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (school_id, student_id)
      );

      CREATE TABLE IF NOT EXISTS classrooms (
        classroom_id TEXT NOT NULL,
        school_id TEXT NOT NULL REFERENCES schools(id),
        name TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        signed_jws TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (school_id, classroom_id)
      );

      CREATE TABLE IF NOT EXISTS classroom_teachers (
        classroom_id TEXT NOT NULL,
        school_id TEXT NOT NULL,
        tid TEXT NOT NULL,
        name TEXT NOT NULL,
        public_jwk TEXT NOT NULL,
        PRIMARY KEY (school_id, classroom_id, tid)
      );

      CREATE TABLE IF NOT EXISTS classroom_students (
        classroom_id TEXT NOT NULL,
        school_id TEXT NOT NULL,
        student_id TEXT NOT NULL,
        PRIMARY KEY (school_id, classroom_id, student_id)
      );

      CREATE TABLE IF NOT EXISTS guardian_statements (
        gid TEXT NOT NULL,
        student_id TEXT NOT NULL,
        school_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('grant', 'revoke')),
        signed_jws TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (school_id, student_id, gid)
      );

      CREATE TABLE IF NOT EXISTS commands (
        cmd_id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL,
        classroom_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN ('lock', 'unlock')),
        signed_jws TEXT NOT NULL,
        iat INTEGER NOT NULL,
        exp INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS device_acks (
        device_id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        locked INTEGER NOT NULL,
        reason TEXT NOT NULL,
        locked_until INTEGER,
        quality TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  // --- SCHOOLS ---
  createSchool(id: string, name: string): {
    id: string;
    name: string;
    schoolKey: EcPublicJwk;
    timeKey: EcPublicJwk;
  } {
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
    const now = Date.now();

    const stmt = this.db.prepare(`
      INSERT INTO schools (id, name, school_key_private, school_key_public, time_key_private, time_key_public, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      name,
      schoolKeyPair.privateJwkJson,
      schoolKeyPair.publicJwkJson,
      timeKeyPair.privateJwkJson,
      timeKeyPair.publicJwkJson,
      now,
    );

    return {
      id,
      name,
      schoolKey: schoolKeyPair.publicJwk,
      timeKey: timeKeyPair.publicJwk,
    };
  }

  getSchool(id: string): {
    id: string;
    name: string;
    schoolKeyRecord: KeyPairRecord;
    timeKeyRecord: KeyPairRecord;
  } | null {
    const stmt = this.db.prepare(`SELECT * FROM schools WHERE id = ?`);
    const row = stmt.get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      name: row.name as string,
      schoolKeyRecord: loadP256KeyPair(row.school_key_private as string),
      timeKeyRecord: loadP256KeyPair(row.time_key_private as string),
    };
  }

  listSchools(): Array<{ id: string; name: string }> {
    const stmt = this.db.prepare(`SELECT id, name FROM schools ORDER BY id ASC`);
    return stmt.all() as unknown as Array<{ id: string; name: string }>;
  }

  // --- STUDENTS ---
  createStudent(schoolId: string, studentId: string, name: string, deviceId: string) {
    const existing = this.getStudent(studentId);
    if (existing) return existing;
    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO students (student_id, school_id, name, device_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(studentId, schoolId, name, deviceId, now);

    // Inicializa el guardian roster vacío (con v=1)
    this.refreshGuardianRoster(schoolId, studentId);

    return { studentId, schoolId, name, deviceId };
  }

  getStudent(studentId: string): {
    studentId: string;
    schoolId: string;
    name: string;
    deviceId: string;
  } | null {
    const stmt = this.db.prepare(`SELECT * FROM students WHERE student_id = ?`);
    const row = stmt.get(studentId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      studentId: row.student_id as string,
      schoolId: row.school_id as string,
      name: row.name as string,
      deviceId: row.device_id as string,
    };
  }

  getStudentByDevice(deviceId: string) {
    const stmt = this.db.prepare(`SELECT * FROM students WHERE device_id = ?`);
    const row = stmt.get(deviceId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      studentId: row.student_id as string,
      schoolId: row.school_id as string,
      name: row.name as string,
      deviceId: row.device_id as string,
    };
  }

  listStudents(schoolId: string) {
    const stmt = this.db.prepare(`SELECT * FROM students WHERE school_id = ? ORDER BY student_id ASC`);
    const rows = stmt.all(schoolId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      studentId: r.student_id as string,
      schoolId: r.school_id as string,
      name: r.name as string,
      deviceId: r.device_id as string,
    }));
  }

  // --- GUARDIANS & ROSTER ---
  setGuardian(
    schoolId: string,
    studentId: string,
    gid: string,
    name: string,
    publicJwk: EcPublicJwk,
    status: 'active' | 'suspended' = 'active',
  ) {
    const now = Date.now();
    const upsert = this.db.prepare(`
      INSERT INTO guardians (gid, school_id, student_id, name, public_jwk, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(school_id, student_id, gid) DO UPDATE SET
        name = excluded.name,
        public_jwk = excluded.public_jwk,
        status = excluded.status
    `);
    upsert.run(gid, schoolId, studentId, name, JSON.stringify(publicJwk), status, now);

    return this.refreshGuardianRoster(schoolId, studentId);
  }

  refreshGuardianRoster(schoolId: string, studentId: string): string {
    const school = this.getSchool(schoolId);
    if (!school) throw new Error(`Escuela no encontrada: ${schoolId}`);

    const existingStmt = this.db.prepare(`
      SELECT version, grant_policy FROM guardian_rosters WHERE school_id = ? AND student_id = ?
    `);
    const existing = existingStmt.get(schoolId, studentId) as Record<string, unknown> | undefined;
    const nextVersion = existing ? (existing.version as number) + 1 : 1;
    const policy = (existing?.grant_policy as 'any' | 'all') ?? 'any';

    const guardiansStmt = this.db.prepare(`
      SELECT gid, public_jwk, status FROM guardians WHERE school_id = ? AND student_id = ? ORDER BY gid ASC
    `);
    const guardianRows = guardiansStmt.all(schoolId, studentId) as Array<Record<string, unknown>>;
    const guardiansList = guardianRows.map((r) => ({
      gid: r.gid as string,
      jwk: JSON.parse(r.public_jwk as string) as EcPublicJwk,
      status: r.status as 'active' | 'suspended',
    }));

    const payload: GuardianRosterPayload = {
      v: 1,
      schoolId,
      studentId,
      version: nextVersion,
      iat: Date.now(),
      grantPolicy: policy,
      guardians: guardiansList,
    };

    const signedJws = signGuardianRoster(school.schoolKeyRecord, payload);

    const saveStmt = this.db.prepare(`
      INSERT INTO guardian_rosters (school_id, student_id, version, grant_policy, signed_jws, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(school_id, student_id) DO UPDATE SET
        version = excluded.version,
        signed_jws = excluded.signed_jws,
        updated_at = excluded.updated_at
    `);
    saveStmt.run(schoolId, studentId, nextVersion, policy, signedJws, Date.now());

    return signedJws;
  }

  getGuardianRoster(schoolId: string, studentId: string): string | null {
    const stmt = this.db.prepare(`
      SELECT signed_jws FROM guardian_rosters WHERE school_id = ? AND student_id = ?
    `);
    const row = stmt.get(schoolId, studentId) as Record<string, unknown> | undefined;
    return (row?.signed_jws as string) ?? null;
  }

  // --- CLASSROOMS & ROSTER ---
  createClassroom(schoolId: string, classroomId: string, name: string) {
    const school = this.getSchool(schoolId);
    if (!school) throw new Error(`Escuela no encontrada: ${schoolId}`);

    const existingStmt = this.db.prepare(`
      SELECT * FROM classrooms WHERE school_id = ? AND classroom_id = ?
    `);
    if (existingStmt.get(schoolId, classroomId)) {
      return this.getClassroomRoster(schoolId, classroomId);
    }

    const payload: ClassroomRosterPayload = {
      v: 1,
      schoolId,
      classroomId,
      version: 1,
      iat: Date.now(),
      teachers: [],
      students: [],
    };
    const signedJws = signClassroomRoster(school.schoolKeyRecord, payload);

    const now = Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO classrooms (classroom_id, school_id, name, version, signed_jws, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)
    `);
    stmt.run(classroomId, schoolId, name, signedJws, now, now);

    return signedJws;
  }

  addClassroomTeacher(
    schoolId: string,
    classroomId: string,
    tid: string,
    name: string,
    publicJwk: EcPublicJwk,
  ) {
    const stmt = this.db.prepare(`
      INSERT INTO classroom_teachers (classroom_id, school_id, tid, name, public_jwk)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(school_id, classroom_id, tid) DO UPDATE SET
        name = excluded.name,
        public_jwk = excluded.public_jwk
    `);
    stmt.run(classroomId, schoolId, tid, name, JSON.stringify(publicJwk));

    return this.refreshClassroomRoster(schoolId, classroomId);
  }

  addClassroomStudent(schoolId: string, classroomId: string, studentId: string) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO classroom_students (classroom_id, school_id, student_id)
      VALUES (?, ?, ?)
    `);
    stmt.run(classroomId, schoolId, studentId);

    return this.refreshClassroomRoster(schoolId, classroomId);
  }

  refreshClassroomRoster(schoolId: string, classroomId: string): string {
    const school = this.getSchool(schoolId);
    if (!school) throw new Error(`Escuela no encontrada: ${schoolId}`);

    const classStmt = this.db.prepare(`
      SELECT version FROM classrooms WHERE school_id = ? AND classroom_id = ?
    `);
    const cls = classStmt.get(schoolId, classroomId) as Record<string, unknown> | undefined;
    if (!cls) throw new Error(`Aula no encontrada: ${classroomId}`);
    const nextVersion = (cls.version as number) + 1;

    const teachersStmt = this.db.prepare(`
      SELECT tid, public_jwk FROM classroom_teachers WHERE school_id = ? AND classroom_id = ? ORDER BY tid ASC
    `);
    const teacherRows = teachersStmt.all(schoolId, classroomId) as Array<Record<string, unknown>>;
    const teachers = teacherRows.map((r) => ({
      tid: r.tid as string,
      jwk: JSON.parse(r.public_jwk as string) as EcPublicJwk,
    }));

    const studentsStmt = this.db.prepare(`
      SELECT student_id FROM classroom_students WHERE school_id = ? AND classroom_id = ? ORDER BY student_id ASC
    `);
    const studentRows = studentsStmt.all(schoolId, classroomId) as Array<Record<string, unknown>>;
    const students = studentRows.map((r) => r.student_id as string);

    const payload: ClassroomRosterPayload = {
      v: 1,
      schoolId,
      classroomId,
      version: nextVersion,
      iat: Date.now(),
      teachers,
      students,
    };

    const signedJws = signClassroomRoster(school.schoolKeyRecord, payload);

    const updateStmt = this.db.prepare(`
      UPDATE classrooms SET version = ?, signed_jws = ?, updated_at = ?
      WHERE school_id = ? AND classroom_id = ?
    `);
    updateStmt.run(nextVersion, signedJws, Date.now(), schoolId, classroomId);

    return signedJws;
  }

  getClassroomRoster(schoolId: string, classroomId: string): string | null {
    const stmt = this.db.prepare(`
      SELECT signed_jws FROM classrooms WHERE school_id = ? AND classroom_id = ?
    `);
    const row = stmt.get(schoolId, classroomId) as Record<string, unknown> | undefined;
    return (row?.signed_jws as string) ?? null;
  }

  listClassrooms(schoolId: string) {
    const stmt = this.db.prepare(`
      SELECT classroom_id, name, version FROM classrooms WHERE school_id = ? ORDER BY classroom_id ASC
    `);
    return stmt.all(schoolId) as Array<{ classroom_id: string; name: string; version: number }>;
  }

  getClassroomsForStudent(schoolId: string, studentId: string): string[] {
    const stmt = this.db.prepare(`
      SELECT classroom_id FROM classroom_students WHERE school_id = ? AND student_id = ?
    `);
    const rows = stmt.all(schoolId, studentId) as Array<Record<string, unknown>>;
    return rows.map((r) => r.classroom_id as string);
  }

  getStudentsForClassroom(schoolId: string, classroomId: string): string[] {
    const stmt = this.db.prepare(`
      SELECT student_id FROM classroom_students WHERE school_id = ? AND classroom_id = ?
    `);
    const rows = stmt.all(schoolId, classroomId) as Array<Record<string, unknown>>;
    return rows.map((r) => r.student_id as string);
  }

  // --- STATEMENTS (TUTOR GRANTS & REVOCATIONS) ---
  saveGuardianStatement(
    schoolId: string,
    studentId: string,
    gid: string,
    seq: number,
    kind: 'grant' | 'revoke',
    signedJws: string,
  ) {
    const stmt = this.db.prepare(`
      INSERT INTO guardian_statements (gid, student_id, school_id, seq, kind, signed_jws, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(school_id, student_id, gid) DO UPDATE SET
        seq = excluded.seq,
        kind = excluded.kind,
        signed_jws = excluded.signed_jws,
        updated_at = excluded.updated_at
      WHERE excluded.seq >= guardian_statements.seq
    `);
    return stmt.run(gid, studentId, schoolId, seq, kind, signedJws, Date.now());
  }

  getGuardianStatementsForStudent(schoolId: string, studentId: string): string[] {
    const stmt = this.db.prepare(`
      SELECT signed_jws FROM guardian_statements WHERE school_id = ? AND student_id = ?
    `);
    const rows = stmt.all(schoolId, studentId) as Array<Record<string, unknown>>;
    return rows.map((r) => r.signed_jws as string);
  }

  // --- COMMANDS (TEACHER LOCK/UNLOCK) ---
  saveCommand(
    cmdId: string,
    schoolId: string,
    classroomId: string,
    sessionId: string,
    action: 'lock' | 'unlock',
    signedJws: string,
    iat: number,
    exp?: number,
  ) {
    const stmt = this.db.prepare(`
      INSERT INTO commands (cmd_id, school_id, classroom_id, session_id, action, signed_jws, iat, exp, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(cmd_id) DO UPDATE SET
        signed_jws = excluded.signed_jws
    `);
    stmt.run(cmdId, schoolId, classroomId, sessionId, action, signedJws, iat, exp ?? null, Date.now());
  }

  getActiveCommandsForClassroom(schoolId: string, classroomId: string): string[] {
    // Retorna comandos de las últimas 8 horas
    const cutoff = Date.now() - 8 * 3600 * 1000;
    const stmt = this.db.prepare(`
      SELECT signed_jws FROM commands
      WHERE school_id = ? AND classroom_id = ? AND created_at >= ?
      ORDER BY iat ASC
    `);
    const rows = stmt.all(schoolId, classroomId, cutoff) as Array<Record<string, unknown>>;
    return rows.map((r) => r.signed_jws as string);
  }

  // --- ACKS ---
  saveAck(
    deviceId: string,
    studentId: string,
    locked: boolean,
    reason: string,
    lockedUntil: number | null,
    quality: string,
  ) {
    const stmt = this.db.prepare(`
      INSERT INTO device_acks (device_id, student_id, locked, reason, locked_until, quality, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET
        student_id = excluded.student_id,
        locked = excluded.locked,
        reason = excluded.reason,
        locked_until = excluded.locked_until,
        quality = excluded.quality,
        updated_at = excluded.updated_at
    `);
    stmt.run(deviceId, studentId, locked ? 1 : 0, reason, lockedUntil ?? null, quality, Date.now());
  }

  getClassroomAcks(schoolId: string, classroomId: string) {
    const stmt = this.db.prepare(`
      SELECT
        s.student_id,
        s.name as student_name,
        s.device_id,
        a.locked,
        a.reason,
        a.locked_until,
        a.quality,
        a.updated_at
      FROM classroom_students cs
      JOIN students s ON s.student_id = cs.student_id AND s.school_id = cs.school_id
      LEFT JOIN device_acks a ON a.device_id = s.device_id
      WHERE cs.school_id = ? AND cs.classroom_id = ?
      ORDER BY s.student_id ASC
    `);
    return stmt.all(schoolId, classroomId) as Array<{
      student_id: string;
      student_name: string;
      device_id: string;
      locked: number | null;
      reason: string | null;
      locked_until: number | null;
      quality: string | null;
      updated_at: number | null;
    }>;
  }
}

// Instancia singleton para el backend
export const db = new Database();
