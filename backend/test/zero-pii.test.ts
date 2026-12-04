// Criterio de salida del Sprint 3: la base no tiene columnas de datos personales.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Database } from '../src/db.ts';
import { testSecrets } from './helpers.ts';

// Prohibidas en cualquier tabla. Un nombre de columna que las contenga también falla
// (student_name, guardian_email, …).
const FORBIDDEN = [
  'name', 'nombre', 'apellido', 'surname', 'email', 'mail', 'phone', 'telefono', 'dni', 'document', 'documento',
  'cuil', 'cuit', 'birth', 'nacimiento', 'address', 'direccion', 'domicilio', 'lat', 'lng', 'lon', 'location',
  'ubicacion', 'gps', 'photo', 'foto', 'internal_id', 'legajo', 'device_id', 'imei', 'serial', 'mac', 'ip',
];

// Rótulos institucionales, no de personas.
const ALLOWED = new Set(['schools.name', 'classrooms.name']);

function violations(schema: Record<string, string[]>): string[] {
  const out: string[] = [];
  for (const [table, columns] of Object.entries(schema)) {
    for (const column of columns) {
      if (ALLOWED.has(`${table}.${column}`)) continue;
      const parts = column.toLowerCase().split('_');
      if (FORBIDDEN.some((f) => parts.includes(f) || column.toLowerCase() === f)) out.push(`${table}.${column}`);
    }
  }
  return out;
}

test('una base nueva no tiene columnas de datos personales', () => {
  const db = new Database(':memory:', testSecrets());
  const schema = db.schema();
  assert.ok(Object.keys(schema).includes('students'));
  assert.deepEqual(violations(schema), []);
  db.close();
});

test('el detector encuentra las columnas del esquema anterior', () => {
  assert.deepEqual(violations({ students: ['student_id', 'name', 'device_id'], guardians: ['gid', 'guardian_email'] }), [
    'students.name',
    'students.device_id',
    'guardians.guardian_email',
  ]);
});

test('migrar una base del MVP anterior quita los nombres y sella las claves privadas', async () => {
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'aulafoco-mig-'));
  const path = join(dir, 'legacy.db');
  try {
    // Base con el esquema y los datos del MVP previo (sin user_version).
    const secrets = testSecrets();
    const legacy = new DatabaseSync(path);
    const { MIGRATIONS } = await import('../src/migrate.ts');
    MIGRATIONS[0]!.up(legacy, secrets);
    const { generateP256KeyPair } = await import('../src/keys.ts');
    const sk = generateP256KeyPair();
    const tk = generateP256KeyPair();
    legacy
      .prepare('INSERT INTO schools VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('esc-1', 'Escuela 1', sk.privateJwkJson, sk.publicJwkJson, tk.privateJwkJson, tk.publicJwkJson, 1);
    legacy.prepare('INSERT INTO students VALUES (?, ?, ?, ?, ?)').run('alu-1', 'esc-1', 'Juan Pérez', 'cel-1', 1);
    legacy.prepare('INSERT INTO guardians VALUES (?, ?, ?, ?, ?, ?, ?)').run('tut-1', 'esc-1', 'alu-1', 'María Pérez', sk.publicJwkJson, 'active', 1);
    legacy.close();

    const db = new Database(path, secrets);
    assert.deepEqual(violations(db.schema()), []);
    const school = db.getSchool('esc-1');
    assert.equal(school?.schoolKeyRecord.kid, sk.kid, 'la clave de escuela sigue siendo la misma');
    assert.ok(db.getStudent('esc-1', 'alu-1'), 'el alumno se conserva');
    assert.equal(db.getStudent('esc-1', 'alu-1')?.deviceKid, null, 'el teléfono viejo debe re-enrolarse');
    assert.ok(db.getGuardianKey('esc-1', 'alu-1', 'tut-1'), 'el tutor se conserva');
    db.close();

    const raw = new DatabaseSync(path);
    const row = raw.prepare('SELECT school_key_private, time_key_private FROM schools').get() as Record<string, string>;
    assert.ok(row.school_key_private!.startsWith('v1.') && !row.school_key_private!.includes('"d"'), 'clave de escuela sellada');
    assert.ok(row.time_key_private!.startsWith('v1.'), 'clave de tiempo sellada');
    assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 2);
    raw.close();

    // Con otra AF_ENCRYPTION_KEY la base no se puede usar.
    const wrong = new Database(path, testSecrets());
    assert.throws(() => wrong.getSchool('esc-1'), /clave incorrecta o dato alterado/);
    wrong.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
