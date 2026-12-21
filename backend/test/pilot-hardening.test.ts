// Pruebas de endurecimiento para piloto (Sprint 6 + Sprint 7):
// migración 0002→0003, heartbeat/presencia, admin auth + RBAC, auditoría encadenada,
// endurecimiento HTTP/TLS/proxy, respaldo cifrado y smoke de carga WebSocket.

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { signJws } from '../../core/src/jws.ts';
import type { Json } from '../../core/src/canonical-json.ts';
import { startServer } from '../src/app.ts';
import { Database } from '../src/db.ts';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/migrate.ts';
import { loadAdminToken, SecretsError } from '../src/crypto/secrets.ts';
import { challengeText } from '../src/crypto/es256.ts';
import { evaluateClassroomHeartbeat, NO_SIGNAL_MS } from '../src/heartbeat.ts';
import { createEncryptedBackup, restoreEncryptedBackup, verifyEncryptedBackup } from '../../scripts/backup-db.mjs';
import { runLoadTest } from '../../scripts/load-test.mjs';
import { createTestKey, signText, testSecrets, TestSocket, type TestKey } from './helpers.ts';

const b64uKey = () => randomBytes(32).toString('base64url');

async function http(
  base: string,
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  headers?: Record<string, string>,
) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}

async function loginOperator(
  base: string,
  role: 'guardian' | 'teacher' | 'admin',
  schoolId: string,
  scopeId: string,
  subjectId: string,
  key: TestKey,
) {
  const ch = await http(base, 'POST', '/api/auth/challenge', {});
  assert.equal(ch.status, 200);
  return http(base, 'POST', '/api/auth/login', {
    challengeId: ch.body.challengeId,
    role,
    schoolId,
    scopeId,
    subjectId,
    sig: signText(key, challengeText.operator(ch.body.nonce, role, schoolId, scopeId, subjectId)),
  });
}

test('migración 0002 → 0003 preserva operator_sessions, habilita role admin y crea school_admins y audit_log sin PII', () => {
  const dir = mkdtempSync(join(tmpdir(), 'af-mig-s67-'));
  const path = join(dir, 'v2.db');
  const secrets = testSecrets();
  try {
    assert.equal(SCHEMA_VERSION, 3);
    const v2 = new DatabaseSync(path);
    v2.exec('PRAGMA foreign_keys = OFF');
    MIGRATIONS[0]!.up(v2, secrets);
    MIGRATIONS[1]!.up(v2, secrets);
    v2.exec('PRAGMA user_version = 2');
    v2.prepare(
      'INSERT INTO operator_sessions (token_hash, role, school_id, scope_id, subject_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run('hash-existing-1', 'teacher', 'esc-1', 'aula-1', 'doc-1', Date.now() + 60_000, Date.now());
    v2.close();

    const db = new Database(path, secrets);
    const schema = db.schema();
    assert.deepEqual(schema.school_admins, ['school_id', 'admin_id', 'public_jwk', 'status', 'created_at']);
    assert.deepEqual(schema.audit_log, [
      'seq',
      'school_id',
      'actor_role',
      'actor_id',
      'action',
      'target_id',
      'payload_hash',
      'prev_hash',
      'entry_hash',
      'created_at',
    ]);
    // Verifica que ninguna columna nueva tenga nombres prohibidos de PII.
    const forbidden = ['name', 'ip', 'device_id', 'email', 'phone', 'dni'];
    for (const table of ['school_admins', 'audit_log'] as const) {
      for (const col of schema[table]!) {
        const parts = col.toLowerCase().split('_');
        assert.ok(!forbidden.some((f) => parts.includes(f) || col.toLowerCase() === f), `columna prohibida: ${table}.${col}`);
      }
    }
    assert.equal(db.healthCheck().schemaVersion, 3);
    db.close();

    const raw = new DatabaseSync(path);
    const row = raw.prepare('SELECT token_hash, role, school_id, scope_id, subject_id FROM operator_sessions').get() as Record<string, string>;
    assert.deepEqual({ ...row }, {
      token_hash: 'hash-existing-1',
      role: 'teacher',
      school_id: 'esc-1',
      scope_id: 'aula-1',
      subject_id: 'doc-1',
    });
    // Ahora se permite role = 'admin'.
    raw
      .prepare('INSERT INTO operator_sessions (token_hash, role, school_id, scope_id, subject_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('hash-admin-1', 'admin', 'esc-1', 'esc-1', 'adm-1', Date.now() + 60_000, Date.now());
    assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 3);
    raw.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadAdminToken exige 32 bytes base64url distinto de otras claves fuera de dev', () => {
  const secrets = testSecrets();
  assert.equal(loadAdminToken({}, { dev: true, secrets }), undefined);
  assert.throws(() => loadAdminToken({}, { dev: false, secrets }), SecretsError);
  assert.throws(() => loadAdminToken({ AF_ADMIN_TOKEN: 'corto' }, { dev: true, secrets }), /32 bytes/);
  assert.throws(
    () => loadAdminToken({ AF_ADMIN_TOKEN: secrets.encryptionKey.toString('base64url') }, { dev: false, secrets }),
    /distinta/,
  );
  assert.throws(
    () => loadAdminToken({ AF_ADMIN_TOKEN: secrets.pepperKey.toString('base64url') }, { dev: false, secrets }),
    /distinta/,
  );
  const token = b64uKey();
  assert.equal(loadAdminToken({ AF_ADMIN_TOKEN: token }, { dev: false, secrets }), token);
});

test('heartbeat.ts y /status reportan active, no_signal (> 2 min), unenrolled, connected, PROTECTION_DISABLED y sessionActive', async () => {
  const now = 1_800_000_000_000;
  const rows = [
    { studentId: 's-active', deviceEnrolled: true, locked: true, reason: 'LOCKED', lockedUntil: now + 60_000, quality: 'synced', updatedAt: now - 10_000 },
    { studentId: 's-stale', deviceEnrolled: true, locked: false, reason: 'PROTECTION_DISABLED', lockedUntil: null, quality: 'degraded', updatedAt: now - NO_SIGNAL_MS - 1 },
    { studentId: 's-never', deviceEnrolled: true, locked: null, reason: null, lockedUntil: null, quality: null, updatedAt: null },
    { studentId: 's-unenrolled', deviceEnrolled: false, locked: null, reason: null, lockedUntil: null, quality: null, updatedAt: null },
  ];
  const evaluated = evaluateClassroomHeartbeat(
    rows,
    (sid) => (sid === 's-active' ? { connected: true, lastSeenAt: now - 1_000 } : { connected: false, lastSeenAt: null }),
    { now, sessionActive: true },
  );
  assert.equal(evaluated[0]?.signal, 'active');
  assert.equal(evaluated[0]?.noSignal, false);
  assert.equal(evaluated[0]?.connected, true);
  assert.equal(evaluated[0]?.lastSeenAt, now - 1_000);

  assert.equal(evaluated[1]?.signal, 'no_signal');
  assert.equal(evaluated[1]?.noSignal, true);
  assert.equal(evaluated[1]?.reason, 'PROTECTION_DISABLED');

  assert.equal(evaluated[2]?.signal, 'no_signal');
  assert.equal(evaluated[2]?.noSignal, true);
  assert.equal(evaluated[2]?.lastSeenAt, null);

  assert.equal(evaluated[3]?.signal, 'unenrolled');
  assert.equal(evaluated[3]?.noSignal, false);
  assert.equal(evaluated[3]?.connected, false);

  // Integración contra servidor real y /status.
  const server = await startServer({ secrets: testSecrets(), dbPath: ':memory:', port: 0 });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const db = server.ctx.db;
    db.createSchool('esc-hb', 'Escuela HB');
    db.createClassroom('esc-hb', 'aula-hb', 'Aula HB');
    const teacher = createTestKey();
    db.addClassroomTeacher('esc-hb', 'aula-hb', 'doc-hb', teacher.pub);
    const sLive = db.createStudent('esc-hb', 'leg-live').studentId;
    const sOff = db.createStudent('esc-hb', 'leg-off').studentId;
    db.addClassroomStudent('esc-hb', 'aula-hb', sLive);
    db.addClassroomStudent('esc-hb', 'aula-hb', sOff);

    const phone = createTestKey();
    const { ticket } = db.issueEnrollmentTicket('esc-hb', sLive);
    db.enrollDevice('esc-hb', sLive, ticket, phone.kid, phone.pub);

    const socket = new TestSocket(wsUrl);
    const ch = await socket.message('challenge');
    socket.send({ type: 'auth', deviceId: phone.kid, sig: signText(phone, challengeText.ws(ch.nonce)) });
    await socket.message('sync');
    socket.send({ type: 'ack', locked: false, reason: 'PROTECTION_DISABLED', lockedUntil: null, quality: 'none' });
    await socket.until(() => db.getClassroomAcks('esc-hb', 'aula-hb').find((a) => a.studentId === sLive)?.reason === 'PROTECTION_DISABLED');

    const tLogin = await loginOperator(base, 'teacher', 'esc-hb', 'aula-hb', 'doc-hb', teacher);
    assert.equal(tLogin.status, 200);
    const st1 = await http(base, 'GET', '/api/schools/esc-hb/classrooms/aula-hb/status', undefined, tLogin.body.token);
    assert.equal(st1.status, 200);
    assert.equal(st1.body.sessionActive, false);
    assert.equal(st1.body.noSignalThresholdMs, NO_SIGNAL_MS);
    const liveRow = st1.body.acks.find((a: any) => a.studentId === sLive);
    const offRow = st1.body.acks.find((a: any) => a.studentId === sOff);
    assert.equal(liveRow.connected, true);
    assert.equal(liveRow.signal, 'active');
    assert.equal(liveRow.reason, 'PROTECTION_DISABLED');
    assert.equal(offRow.signal, 'unenrolled');
    assert.equal(offRow.noSignal, false);

    // Envía lock activo y verifica sessionActive = true, luego unlock y sessionActive = false.
    const tNow = Date.now();
    const lockToken = signJws(
      'af-cmd+jws',
      teacher.kid,
      { v: 1, cmdId: 'cmd-hb-lock', schoolId: 'esc-hb', classroomId: 'aula-hb', tid: 'doc-hb', action: 'lock', sessionId: 'ses-hb', iat: tNow, exp: tNow + 60_000 } as unknown as Json,
      teacher.privateKey,
    );
    assert.equal((await http(base, 'POST', '/api/commands', { token: lockToken }, tLogin.body.token)).status, 200);
    const st2 = await http(base, 'GET', '/api/schools/esc-hb/classrooms/aula-hb/status', undefined, tLogin.body.token);
    assert.equal(st2.body.sessionActive, true);

    const unlockToken = signJws(
      'af-cmd+jws',
      teacher.kid,
      { v: 1, cmdId: 'cmd-hb-unlock', schoolId: 'esc-hb', classroomId: 'aula-hb', tid: 'doc-hb', action: 'unlock', sessionId: 'ses-hb', iat: tNow + 100 } as unknown as Json,
      teacher.privateKey,
    );
    assert.equal((await http(base, 'POST', '/api/commands', { token: unlockToken }, tLogin.body.token)).status, 200);
    const st3 = await http(base, 'GET', '/api/schools/esc-hb/classrooms/aula-hb/status', undefined, tLogin.body.token);
    assert.equal(st3.body.sessionActive, false);

    socket.ws.close();
  } finally {
    await server.close();
  }
});

test('admin auth + RBAC + auditoría encadenada (todas las mutaciones y detección de tampering)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'af-rbac-'));
  const dbPath = join(dir, 'rbac.db');
  const masterToken = b64uKey();
  const server = await startServer({
    secrets: testSecrets(),
    dbPath,
    port: 0,
    adminAuth: { required: true, masterToken },
  });
  const base = `http://127.0.0.1:${server.port}`;

  try {
    // Sin credencial -> 401.
    assert.equal((await http(base, 'POST', '/api/schools', { id: 'esc-a', name: 'Escuela A' })).status, 401);

    // masterToken crea dos escuelas.
    assert.equal((await http(base, 'POST', '/api/schools', { id: 'esc-a', name: 'Escuela A' }, masterToken)).status, 200);
    assert.equal((await http(base, 'POST', '/api/schools', { id: 'esc-b', name: 'Escuela B' }, masterToken)).status, 200);

    // GET públicos siguen abiertos.
    assert.equal((await http(base, 'GET', '/api/schools')).status, 200);
    assert.equal((await http(base, 'GET', '/api/schools/esc-a')).status, 200);

    // Sin credencial en rutas admin de escuela -> 401.
    assert.equal((await http(base, 'POST', '/api/schools/esc-a/students', { internalId: 'l1' })).status, 401);
    assert.equal((await http(base, 'GET', '/api/schools/esc-a/admins')).status, 401);
    assert.equal((await http(base, 'GET', '/api/schools/esc-a/audit')).status, 401);

    // Registrar admin de escuela A con masterToken.
    const adminA = createTestKey();
    assert.equal(
      (await http(base, 'POST', '/api/schools/esc-a/admins', { adminId: 'adm-a', publicJwk: adminA.pub }, masterToken)).status,
      200,
    );
    const listAdmins = await http(base, 'GET', '/api/schools/esc-a/admins', undefined, masterToken);
    assert.equal(listAdmins.status, 200);
    assert.equal(listAdmins.body.admins.length, 1);
    assert.equal(listAdmins.body.admins[0].adminId, 'adm-a');

    // Login admin A: scopeId distinto de schoolId -> 400.
    assert.equal((await loginOperator(base, 'admin', 'esc-a', 'otra', 'adm-a', adminA)).status, 400);
    const adminALogin = await loginOperator(base, 'admin', 'esc-a', 'esc-a', 'adm-a', adminA);
    assert.equal(adminALogin.status, 200);
    const adminAToken = adminALogin.body.token as string;

    // Admin A no puede crear escuelas ni administrar escuela B -> 403.
    assert.equal((await http(base, 'POST', '/api/schools', { id: 'esc-c', name: 'Escuela C' }, adminAToken)).status, 403);
    assert.equal((await http(base, 'POST', '/api/schools/esc-b/students', { internalId: 'l2' }, adminAToken)).status, 403);
    assert.equal((await http(base, 'GET', '/api/schools/esc-b/audit', undefined, adminAToken)).status, 403);

    // Admin A ejecuta todas las operaciones sobre su escuela A.
    const sRes = await http(base, 'POST', '/api/schools/esc-a/students', { internalId: 'leg-a1' }, adminAToken);
    assert.equal(sRes.status, 200);
    const studentId = sRes.body.studentId as string;

    const tRes = await http(base, 'POST', `/api/schools/esc-a/students/${studentId}/enrollment-tickets`, {}, adminAToken);
    assert.equal(tRes.status, 200);

    const phone = createTestKey();
    const enRes = await http(base, 'POST', '/api/enroll', {
      schoolId: 'esc-a',
      studentId,
      ticket: tRes.body.ticket,
      deviceKey: phone.pub,
      proof: signText(phone, challengeText.enroll('esc-a', studentId, tRes.body.ticket)),
    });
    assert.equal(enRes.status, 200);

    const tutor = createTestKey();
    assert.equal(
      (await http(base, 'POST', `/api/schools/esc-a/students/${studentId}/guardians`, { gid: 'tut-a', publicJwk: tutor.pub }, adminAToken)).status,
      200,
    );
    assert.equal(
      (await http(base, 'POST', '/api/schools/esc-a/classrooms', { classroomId: 'aula-a', name: 'Aula A' }, adminAToken)).status,
      200,
    );
    const teacher = createTestKey();
    assert.equal(
      (await http(base, 'POST', '/api/schools/esc-a/classrooms/aula-a/teachers', { tid: 'doc-a', publicJwk: teacher.pub }, adminAToken)).status,
      200,
    );
    assert.equal(
      (await http(base, 'POST', '/api/schools/esc-a/classrooms/aula-a/students', { studentId }, adminAToken)).status,
      200,
    );

    // Docente no puede acceder a rutas de admin -> 403.
    const teacherToken = (await loginOperator(base, 'teacher', 'esc-a', 'aula-a', 'doc-a', teacher)).body.token as string;
    assert.equal((await http(base, 'GET', '/api/schools/esc-a/audit', undefined, teacherToken)).status, 403);
    assert.equal((await http(base, 'POST', '/api/schools/esc-a/students', { internalId: 'x' }, teacherToken)).status, 403);

    // Relay de tutor y docente dejan auditoría.
    const guardianToken = (await loginOperator(base, 'guardian', 'esc-a', studentId, 'tut-a', tutor)).body.token as string;
    const now = Date.now();
    const grantToken = signJws(
      'af-grant+jws',
      tutor.kid,
      { v: 1, gid: 'tut-a', schoolId: 'esc-a', studentId, seq: 1, iat: now, validFrom: now, validUntil: now + 3_600_000, windows: [[now, now + 3_600_000]] } as unknown as Json,
      tutor.privateKey,
    );
    assert.equal((await http(base, 'POST', '/api/grants', { token: grantToken }, guardianToken)).status, 200);
    const cmdToken = signJws(
      'af-cmd+jws',
      teacher.kid,
      { v: 1, cmdId: 'cmd-aud-1', schoolId: 'esc-a', classroomId: 'aula-a', tid: 'doc-a', action: 'lock', sessionId: 'ses-a', iat: now, exp: now + 60_000 } as unknown as Json,
      teacher.privateKey,
    );
    assert.equal((await http(base, 'POST', '/api/commands', { token: cmdToken }, teacherToken)).status, 200);

    // Verificar auditoría via API.
    const auditRes = await http(base, 'GET', '/api/schools/esc-a/audit?limit=50', undefined, adminAToken);
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.body.chain.valid, true);
    assert.equal(auditRes.body.chain.brokenAtSeq, null);
    const actions = new Set(auditRes.body.entries.map((e: any) => e.action));
    for (const expected of [
      'school.create',
      'admin.register',
      'student.create',
      'enrollment_ticket.issue',
      'device.enroll',
      'guardian.set',
      'classroom.create',
      'classroom.teacher.add',
      'classroom.student.add',
      'relay.guardian_statement',
      'relay.command',
    ]) {
      assert.ok(actions.has(expected), `falta acción auditada: ${expected}`);
    }
    // Ningún secreto/token/PII crudo guardado en auditoría.
    const rawAuditText = JSON.stringify(auditRes.body.entries);
    assert.ok(!rawAuditText.includes(tRes.body.ticket));
    assert.ok(!rawAuditText.includes(grantToken));
    assert.ok(!rawAuditText.includes(cmdToken));
    assert.ok(!rawAuditText.includes('leg-a1'));

    // Tampering directo en SQLite -> verifyAuditChain detecta seq exacto.
    const targetEntry = auditRes.body.entries.find((e: any) => e.action === 'student.create');
    assert.ok(targetEntry);
    const raw = new DatabaseSync(dbPath);
    raw.prepare('UPDATE audit_log SET action = ? WHERE seq = ?').run('tampered.action', targetEntry.seq);
    raw.close();

    const broken = server.ctx.db.verifyAuditChain();
    assert.equal(broken.valid, false);
    assert.equal(broken.brokenAtSeq, targetEntry.seq);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AF_REQUIRE_TLS, headers de seguridad, X-Request-Id, AF_TRUST_PROXY y /health', async () => {
  const server = await startServer({
    secrets: testSecrets(),
    dbPath: ':memory:',
    port: 0,
    requireTls: true,
    trustProxy: true,
    adminAuth: { required: true, masterToken: b64uKey() },
  });
  const base = `http://127.0.0.1:${server.port}`;

  try {
    // /health permitido sin HTTPS y enriquecido.
    const health = await http(base, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.service, 'aulafoco-backend');
    assert.equal(health.body.schemaVersion, 3);
    assert.equal(health.body.connectedDevices, 0);
    assert.equal(health.body.adminAuthEnabled, true);
    assert.equal(health.body.tlsRequired, true);
    assert.ok(health.headers.get('x-request-id'));
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('permissions-policy'), 'geolocation=(), microphone=(), camera=()');

    // HTTP en ruta /api/* -> 426.
    const plain = await http(base, 'GET', '/api/schools');
    assert.equal(plain.status, 426);
    assert.equal(plain.body.ok, false);
    assert.ok(plain.headers.get('x-request-id'));

    // X-Forwarded-Proto: https -> 200 + HSTS.
    const tls = await http(base, 'GET', '/api/schools', undefined, undefined, { 'X-Forwarded-Proto': 'https' });
    assert.equal(tls.status, 200);
    assert.equal(tls.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');

    // AF_TRUST_PROXY: agotar rate limit de /api/auth para IP 1 no bloquea IP 2.
    let saw429 = false;
    for (let i = 0; i < 25; i++) {
      const r = await http(base, 'POST', '/api/auth/challenge', {}, undefined, {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '203.0.113.10, 10.0.0.1',
      });
      if (r.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true);
    const otherIp = await http(base, 'POST', '/api/auth/challenge', {}, undefined, {
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-For': '203.0.113.20, 10.0.0.1',
    });
    assert.equal(otherIp.status, 200);
  } finally {
    await server.close();
  }
});

test('backup-db.mjs: ida y vuelta cifrada, rechazo de clave errónea o alteración y cadena de auditoría intacta', () => {
  const dir = mkdtempSync(join(tmpdir(), 'af-backup-test-'));
  const dbPath = join(dir, 'source.db');
  const backupPath = join(dir, 'backup.afbk');
  const restoredPath = join(dir, 'restored.db');
  const key = b64uKey();
  const wrongKey = b64uKey();
  const secrets = testSecrets();

  try {
    const db = new Database(dbPath, secrets);
    db.createSchool('esc-bk', 'Escuela Backup');
    db.appendAudit({ schoolId: 'esc-bk', actorRole: 'master', actorId: 'master', action: 'school.create', targetId: 'esc-bk', payload: { id: 'esc-bk' } });
    db.appendAudit({ schoolId: 'esc-bk', actorRole: 'master', actorId: 'master', action: 'student.create', targetId: 's1', payload: { studentId: 's1' } });
    assert.equal(db.verifyAuditChain().valid, true);
    db.close();

    const created = createEncryptedBackup(dbPath, backupPath, key);
    assert.ok(created.bytes > 0);
    assert.match(created.sha256, /^[0-9a-f]{64}$/);

    const verified = verifyEncryptedBackup(backupPath, key);
    assert.equal(verified.ok, true);
    assert.equal(verified.schemaVersion, 3);
    assert.equal(verified.sha256, created.sha256);

    assert.throws(() => verifyEncryptedBackup(backupPath, wrongKey), /clave incorrecta/);

    // Archivo alterado -> falla.
    const tamperedPath = join(dir, 'tampered.afbk');
    const bytes = readFileSync(backupPath);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1]! ^ 0xff) & 0xff;
    writeFileSync(tamperedPath, bytes);
    assert.throws(() => verifyEncryptedBackup(tamperedPath, key), /alterado/);

    const restored = restoreEncryptedBackup(backupPath, restoredPath, key);
    assert.equal(restored.schemaVersion, 3);
    const restoredDb = new Database(restoredPath, secrets);
    assert.ok(restoredDb.getSchool('esc-bk'));
    const chain = restoredDb.verifyAuditChain();
    assert.equal(chain.valid, true);
    assert.equal(chain.total, 2);
    restoredDb.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('load-test.mjs smoke con 50 dispositivos (50/50 acuses)', async () => {
  const result = await runLoadTest({ devices: 50, port: 0 });
  assert.equal(result.devices, 50);
  assert.equal(result.acksReceived, 50);
  assert.ok(result.connectMs >= 0);
  assert.ok(result.broadcastP50Ms >= 0);
  assert.ok(result.broadcastP95Ms >= result.broadcastP50Ms);
  assert.ok(result.rssMb > 0);
});
