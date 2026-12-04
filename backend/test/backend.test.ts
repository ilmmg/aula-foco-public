import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { Database } from '../src/db.ts';
import { testSecrets } from './helpers.ts';
import { jwkThumbprint, parsePublicJwk } from '../../core/src/jwk.ts';
import { signJws } from '../../core/src/jws.ts';
import {
  createDeviceState,
  observe,
  beginTimeSync,
  ingest,
  decide,
} from '../../core/src/engine.ts';
import type {
  EcPublicJwk,
  Env,
  GrantPayload,
  LockCommandPayload,
  UnlockCommandPayload,
} from '../../core/src/types.ts';
import type { Json } from '../../core/src/canonical-json.ts';

function createTestKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = parsePublicJwk(publicKey.export({ format: 'jwk' }))!;
  const kid = jwkThumbprint(pub);
  return { privateKey, pub, kid };
}

test('Flujo completo end-to-end con Backend y Core', async (t) => {
  // Base de datos en memoria para el test
  const db = new Database(':memory:', testSecrets());

  const schoolId = 'escuela-san-martin';
  const classroomId = 'aula-3b';

  // 1. Crear Escuela y claves
  const school = db.createSchool(schoolId, 'Escuela Gral. San Martín');
  assert.equal(school.id, schoolId);

  // 2. Alta del alumno con el ID interno de la escuela: el servidor guarda solo el seudónimo.
  const { studentId } = db.createStudent(schoolId, 'legajo-0042');
  assert.match(studentId, /^s[A-Za-z0-9_-]{22}$/);

  // Enrolamiento presencial: el teléfono genera su clave y usa el ticket del QR.
  const deviceKey = createTestKey();
  const deviceId = deviceKey.kid;
  const { ticket } = db.issueEnrollmentTicket(schoolId, studentId);
  assert.deepEqual(db.enrollDevice(schoolId, studentId, ticket, deviceId, deviceKey.pub), { ok: true, previousKid: null });
  assert.equal(db.getStudent(schoolId, studentId)?.deviceKid, deviceId);

  const schoolRecord = db.getSchool(schoolId)!;
  const enrollment = {
    deviceId,
    studentId,
    schoolId,
    schoolKey: schoolRecord.schoolKeyRecord.publicJwk,
    timeKey: schoolRecord.timeKeyRecord.publicJwk,
  };

  // El alumno inicializa su estado local con el core
  let state = createDeviceState(enrollment);
  const baseTime = 1770000000000;
  const env: Env = {
    monoMs: 10000,
    bootId: 'boot-1',
    wallMs: baseTime,
    autoTime: true,
  };
  state = observe(state, env);

  // 3. Registrar Tutor A con su clave pública
  const guardianKey = createTestKey();
  const guardianToken = db.setGuardian(
    schoolId,
    studentId,
    'tutor-mama',
    guardianKey.pub,
    'active',
  );
  assert.ok(guardianToken.startsWith('eyJ'));

  // El alumno recibe e ingesta el padrón de tutores
  const ing1 = ingest(state, env, guardianToken);
  assert.equal(ing1.result.ok, true);
  assert.equal(ing1.result.effect, 'roster-updated');
  state = ing1.state;

  // 4. Crear Aula, registrar Docente y agregar Alumno
  db.createClassroom(schoolId, classroomId, '3er Año B');
  const teacherKey = createTestKey();
  db.addClassroomTeacher(schoolId, classroomId, 'docente-carlos', teacherKey.pub);
  const classroomToken = db.addClassroomStudent(schoolId, classroomId, studentId);

  // El alumno recibe e ingesta el padrón de aula
  const ing2 = ingest(state, env, classroomToken);
  assert.equal(ing2.result.ok, true);
  assert.equal(ing2.result.effect, 'classroom-updated');
  state = ing2.state;

  // 5. Sincronización de hora (beginTimeSync + atestación del backend)
  const nonce = 'abcdef1234567890abcdef1234567890';
  state = beginTimeSync(state, env, nonce);

  // El backend firma la hora actual con el nonce
  const timeToken = signJws(
    'af-time+jws',
    schoolRecord.timeKeyRecord.kid,
    { v: 1, t: baseTime + 10, nonce } as unknown as Json,
    schoolRecord.timeKeyRecord.privateKey,
  );
  const ing3 = ingest(state, { ...env, monoMs: 10100, wallMs: baseTime + 100 }, timeToken);
  assert.equal(ing3.result.ok, true);
  assert.equal(ing3.result.effect, 'time-anchored');
  state = ing3.state;

  // Decisión actual: no hay sesiones activas todavía
  let decision = decide(state, env);
  assert.equal(decision.locked, false);
  assert.equal(decision.reason, 'NO_SESSION');

  // 6. Tutor A autoriza ventana horaria (Llave 1)
  // Ventana: desde baseTime hasta baseTime + 4 horas
  const grantPayload: GrantPayload = {
    v: 1,
    gid: 'tutor-mama',
    schoolId,
    studentId,
    seq: 1,
    iat: baseTime,
    validFrom: baseTime,
    validUntil: baseTime + 24 * 3600 * 1000,
    windows: [[baseTime, baseTime + 4 * 3600 * 1000]],
  };
  const grantToken = signJws(
    'af-grant+jws',
    guardianKey.kid,
    grantPayload as unknown as Json,
    guardianKey.privateKey,
  );

  const ing4 = ingest(state, env, grantToken);
  assert.equal(ing4.result.ok, true);
  assert.equal(ing4.result.effect, 'statement-recorded');
  state = ing4.state;

  // Ahora el tutor autorizó, pero el docente no ha bloqueado
  decision = decide(state, env);
  assert.equal(decision.locked, false);
  assert.equal(decision.reason, 'NO_SESSION');

  // 7. Docente bloquea el aula (Llave 2)
  const lockPayload: LockCommandPayload = {
    v: 1,
    cmdId: 'cmd-bloqueo-1',
    schoolId,
    classroomId,
    tid: 'docente-carlos',
    action: 'lock',
    sessionId: 'sesion-clase-historia',
    iat: baseTime + 1000,
    exp: baseTime + 2 * 3600 * 1000, // 2 horas
  };
  const lockToken = signJws(
    'af-cmd+jws',
    teacherKey.kid,
    lockPayload as unknown as Json,
    teacherKey.privateKey,
  );

  const ing5 = ingest(state, { ...env, monoMs: 11000, wallMs: baseTime + 1000 }, lockToken);
  assert.equal(ing5.result.ok, true);
  assert.equal(ing5.result.effect, 'session-started');
  state = ing5.state;

  // 8. DECISIÓN: AMBAS LLAVES COINCIDEN -> BLOQUEADO!
  decision = decide(state, { ...env, monoMs: 11000, wallMs: baseTime + 1000 });
  assert.equal(decision.locked, true);
  assert.equal(decision.reason, 'LOCKED');
  assert.equal(decision.lockedUntil, baseTime + 2 * 3600 * 1000);
  assert.equal(decision.locks.length, 1);
  assert.equal(decision.locks[0].sessionId, 'sesion-clase-historia');

  // 9. Docente desbloquea
  const unlockPayload: UnlockCommandPayload = {
    v: 1,
    cmdId: 'cmd-desbloqueo-1',
    schoolId,
    classroomId,
    tid: 'docente-carlos',
    action: 'unlock',
    sessionId: 'sesion-clase-historia',
    iat: baseTime + 1500,
  };
  const unlockToken = signJws(
    'af-cmd+jws',
    teacherKey.kid,
    unlockPayload as unknown as Json,
    teacherKey.privateKey,
  );

  const ing6 = ingest(state, { ...env, monoMs: 11500, wallMs: baseTime + 1500 }, unlockToken);
  assert.equal(ing6.result.ok, true);
  assert.equal(ing6.result.effect, 'session-ended');
  state = ing6.state;

  // 10. DECISIÓN TRAS DESBLOQUEO -> LIBRE!
  decision = decide(state, { ...env, monoMs: 11500, wallMs: baseTime + 1500 });
  assert.equal(decision.locked, false);
  assert.equal(decision.reason, 'NO_SESSION');
});
