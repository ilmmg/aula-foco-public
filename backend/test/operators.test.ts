// Inicio de sesión de tutores y docentes por desafío firmado, y verificación de tokens en el relay.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { signJws } from '../../core/src/jws.ts';
import type { Json } from '../../core/src/canonical-json.ts';
import { startServer, type RunningServer } from '../src/app.ts';
import { challengeText } from '../src/crypto/es256.ts';
import { createTestKey, signText, testSecrets, type TestKey } from './helpers.ts';

let server: RunningServer;
let base: string;
const schoolId = 'esc-op';
const classroomId = 'aula-1';
let studentId: string;
const tutor = createTestKey();
const teacher = createTestKey();

before(async () => {
  server = await startServer({ secrets: testSecrets(), dbPath: ':memory:', port: 0 });
  base = `http://127.0.0.1:${server.port}/api`;
  const db = server.ctx.db;
  db.createSchool(schoolId, 'Escuela');
  studentId = db.createStudent(schoolId, 'legajo-9').studentId;
  db.setGuardian(schoolId, studentId, 'tut-1', tutor.pub);
  db.createClassroom(schoolId, classroomId, 'Aula 1');
  db.addClassroomTeacher(schoolId, classroomId, 'doc-1', teacher.pub);
  db.addClassroomStudent(schoolId, classroomId, studentId);
});

after(() => server.close());

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function login(role: 'guardian' | 'teacher', scopeId: string, subjectId: string, key: TestKey) {
  const ch = (await call('POST', '/auth/challenge', {})).body;
  return call('POST', '/auth/login', {
    challengeId: ch.challengeId,
    role,
    schoolId,
    scopeId,
    subjectId,
    sig: signText(key, challengeText.operator(ch.nonce, role, schoolId, scopeId, subjectId)),
  });
}

test('login: firma correcta da sesión; firma ajena o desafío reusado no', async () => {
  const ok = await login('guardian', studentId, 'tut-1', tutor);
  assert.equal(ok.status, 200);
  assert.match(ok.body.token, /^[A-Za-z0-9_-]{43}$/);

  assert.equal((await login('guardian', studentId, 'tut-1', teacher)).status, 403, 'clave de otro');
  assert.equal((await login('teacher', classroomId, 'tut-1', tutor)).status, 403, 'no es docente del aula');

  const ch = (await call('POST', '/auth/challenge', {})).body;
  const body = {
    challengeId: ch.challengeId,
    role: 'teacher',
    schoolId,
    scopeId: classroomId,
    subjectId: 'doc-1',
    sig: signText(teacher, challengeText.operator(ch.nonce, 'teacher', schoolId, classroomId, 'doc-1')),
  };
  assert.equal((await call('POST', '/auth/login', body)).status, 200);
  assert.equal((await call('POST', '/auth/login', body)).status, 403, 'el desafío es de un solo uso');
});

test('el estado del aula exige sesión de docente de esa aula', async () => {
  const path = `/schools/${schoolId}/classrooms/${classroomId}/status`;
  assert.equal((await call('GET', path)).status, 401);
  const tutorSession = (await login('guardian', studentId, 'tut-1', tutor)).body.token;
  assert.equal((await call('GET', path, undefined, tutorSession)).status, 403);
  const teacherSession = (await login('teacher', classroomId, 'doc-1', teacher)).body.token;
  const status = await call('GET', path, undefined, teacherSession);
  assert.equal(status.status, 200);
  assert.deepEqual(Object.keys(status.body.acks[0]).sort(), [
    'connected',
    'deviceEnrolled',
    'lastSeenAt',
    'locked',
    'lockedUntil',
    'noSignal',
    'quality',
    'reason',
    'signal',
    'studentId',
    'updatedAt',
  ]);
});

test('relay: solo acepta tokens del operador de la sesión, firmados con su clave registrada', async () => {
  const now = Date.now();
  const grant = (gid: string, key: TestKey) =>
    signJws('af-grant+jws', key.kid, {
      v: 1, gid, schoolId, studentId, seq: 1, iat: now, validFrom: now, validUntil: now + 3_600_000, windows: [[now, now + 3_600_000]],
    } as unknown as Json, key.privateKey);

  assert.equal((await call('POST', '/grants', { token: grant('tut-1', tutor) })).status, 401, 'sin sesión');

  const session = (await login('guardian', studentId, 'tut-1', tutor)).body.token;
  assert.equal((await call('POST', '/grants', { token: grant('tut-1', teacher) }, session)).status, 403, 'firmado con otra clave');
  assert.equal((await call('POST', '/grants', { token: grant('tut-2', tutor) }, session)).status, 403, 'otro gid');
  assert.equal((await call('POST', '/grants', { token: 'no.es.jws' }, session)).status, 400);
  assert.equal((await call('POST', '/grants', { token: grant('tut-1', tutor) }, session)).status, 200);

  const teacherSession = (await login('teacher', classroomId, 'doc-1', teacher)).body.token;
  const lock = signJws('af-cmd+jws', teacher.kid, {
    v: 1, cmdId: 'cmd-1', schoolId, classroomId, tid: 'doc-1', action: 'lock', sessionId: 'ses-1', iat: now, exp: now + 3_600_000,
  } as unknown as Json, teacher.privateKey);
  assert.equal((await call('POST', '/commands', { token: lock }, session)).status, 403, 'un tutor no envía órdenes');
  assert.equal((await call('POST', '/commands', { token: lock }, teacherSession)).status, 200);
});

test('las altas rechazan nombres y otros datos personales', async () => {
  const student = await call('POST', `/schools/${schoolId}/students`, { internalId: 'legajo-10', name: 'Ana' });
  assert.equal(student.status, 400);
  const guardian = await call('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: 'tut-3', publicJwk: tutor.pub, email: 'a@b.c' });
  assert.equal(guardian.status, 400);
  const teacherRes = await call('POST', `/schools/${schoolId}/classrooms/${classroomId}/teachers`, { tid: 'doc-2', publicJwk: teacher.pub, name: 'Prof' });
  assert.equal(teacherRes.status, 400);

  const created = await call('POST', `/schools/${schoolId}/students`, { internalId: 'legajo-10' });
  assert.equal(created.status, 200);
  assert.match(created.body.studentId, /^s[A-Za-z0-9_-]{22}$/);
  assert.equal((await call('POST', `/schools/${schoolId}/students`, { internalId: 'legajo-10' })).body.studentId, created.body.studentId);
});

test('GET /api/schools/:id nunca expone claves privadas', async () => {
  const res = await call('GET', `/schools/${schoolId}`);
  const text = JSON.stringify(res.body);
  assert.equal(res.status, 200);
  assert.ok(!text.includes('"d"'), 'sin componente privado de JWK');
  assert.ok(!/private/i.test(text));
});
