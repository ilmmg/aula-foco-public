// Migraciones versionadas con PRAGMA user_version. Cada una corre en su propia transacción y sube
// user_version al terminar; si falla, la base queda en la versión anterior. Una base del MVP previo
// (sin user_version) pasa por la 0001, que no cambia nada, y luego por la 0002.

import type { DatabaseSync } from 'node:sqlite';
import { isSealed, seal, type Secrets } from './crypto/secrets.ts';

export interface Migration {
  readonly version: number;
  readonly name: string;
  up(db: DatabaseSync, secrets: Secrets): void;
}

// 0001: el esquema del MVP tal como existía (con IF NOT EXISTS, así reconoce una base ya creada).
const BASE_SCHEMA = `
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
`;

// 0002: sin datos personales. Quita los nombres de alumnos, tutores y docentes; reemplaza el
// deviceId libre por la clave pública del dispositivo; los acuses pasan a identificarse por alumno;
// agrega los tickets de enrolamiento y las sesiones de tutores y docentes. Los teléfonos enrolados
// antes no tenían clave: deben volver a enrolarse con un QR presencial.
const ZERO_PII_SCHEMA = `
  CREATE TABLE students_new (
    student_id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL REFERENCES schools(id),
    device_key_kid TEXT UNIQUE,
    device_key_jwk TEXT,
    device_enrolled_at INTEGER,
    created_at INTEGER NOT NULL
  );
  INSERT INTO students_new (student_id, school_id, created_at)
    SELECT student_id, school_id, created_at FROM students;
  DROP TABLE students;
  ALTER TABLE students_new RENAME TO students;

  CREATE TABLE guardians_new (
    gid TEXT NOT NULL,
    school_id TEXT NOT NULL REFERENCES schools(id),
    student_id TEXT NOT NULL REFERENCES students(student_id),
    public_jwk TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('active', 'suspended')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (school_id, student_id, gid)
  );
  INSERT INTO guardians_new (gid, school_id, student_id, public_jwk, status, created_at)
    SELECT gid, school_id, student_id, public_jwk, status, created_at FROM guardians;
  DROP TABLE guardians;
  ALTER TABLE guardians_new RENAME TO guardians;

  CREATE TABLE classroom_teachers_new (
    classroom_id TEXT NOT NULL,
    school_id TEXT NOT NULL,
    tid TEXT NOT NULL,
    public_jwk TEXT NOT NULL,
    PRIMARY KEY (school_id, classroom_id, tid)
  );
  INSERT INTO classroom_teachers_new (classroom_id, school_id, tid, public_jwk)
    SELECT classroom_id, school_id, tid, public_jwk FROM classroom_teachers;
  DROP TABLE classroom_teachers;
  ALTER TABLE classroom_teachers_new RENAME TO classroom_teachers;

  DROP TABLE device_acks;
  CREATE TABLE device_acks (
    school_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    locked INTEGER NOT NULL,
    reason TEXT NOT NULL,
    locked_until INTEGER,
    quality TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (school_id, student_id)
  );

  CREATE TABLE enrollment_tickets (
    ticket_hash TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE operator_sessions (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('guardian', 'teacher')),
    school_id TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
`;

// 0003: endurecimiento para piloto. Habilita role 'admin' en operator_sessions (preservando filas
// existentes), agrega administradores de escuela por clave pública ES256 y el registro de auditoría
// encadenado por hash sin PII ni secretos.
const PILOT_HARDENING_SCHEMA = `
  CREATE TABLE operator_sessions_new (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('guardian', 'teacher', 'admin')),
    school_id TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  INSERT INTO operator_sessions_new (token_hash, role, school_id, scope_id, subject_id, expires_at, created_at)
    SELECT token_hash, role, school_id, scope_id, subject_id, expires_at, created_at FROM operator_sessions;
  DROP TABLE operator_sessions;
  ALTER TABLE operator_sessions_new RENAME TO operator_sessions;

  CREATE TABLE school_admins (
    school_id TEXT NOT NULL REFERENCES schools(id),
    admin_id TEXT NOT NULL,
    public_jwk TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('active', 'suspended')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (school_id, admin_id)
  );

  CREATE TABLE audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT,
    payload_hash TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_audit_log_school_seq ON audit_log (school_id, seq);
`;

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '0001_base',
    up(db) {
      db.exec(BASE_SCHEMA);
    },
  },
  {
    version: 2,
    name: '0002_zero_pii',
    up(db, secrets) {
      db.exec(ZERO_PII_SCHEMA);
      // Las claves privadas de escuela y de tiempo quedan selladas con AF_ENCRYPTION_KEY.
      const rows = db.prepare('SELECT id, school_key_private, time_key_private FROM schools').all() as Array<{
        id: string;
        school_key_private: string;
        time_key_private: string;
      }>;
      const update = db.prepare('UPDATE schools SET school_key_private = ?, time_key_private = ? WHERE id = ?');
      for (const row of rows) {
        const schoolKey = isSealed(row.school_key_private)
          ? row.school_key_private
          : seal(secrets, row.school_key_private, `school-key:${row.id}`);
        const timeKey = isSealed(row.time_key_private)
          ? row.time_key_private
          : seal(secrets, row.time_key_private, `time-key:${row.id}`);
        update.run(schoolKey, timeKey, row.id);
      }
    },
  },
  {
    version: 3,
    name: '0003_pilot_hardening',
    up(db) {
      db.exec(PILOT_HARDENING_SCHEMA);
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/** Aplica las migraciones pendientes. Devuelve las que corrió. */
export function migrate(db: DatabaseSync, secrets: Secrets): string[] {
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (current > SCHEMA_VERSION) {
    throw new Error(`La base está en la versión ${current}, más nueva que este servidor (${SCHEMA_VERSION})`);
  }
  const applied: string[] = [];
  // Reconstruir tablas exige las claves foráneas desactivadas; se verifican al terminar.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    for (const migration of MIGRATIONS) {
      if (migration.version <= current) continue;
      db.exec('BEGIN');
      try {
        migration.up(db, secrets);
        db.exec(`PRAGMA user_version = ${migration.version}`);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      applied.push(migration.name);
    }
    const broken = db.prepare('PRAGMA foreign_key_check').all();
    if (broken.length > 0) throw new Error(`Claves foráneas rotas tras migrar: ${JSON.stringify(broken)}`);
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  return applied;
}
