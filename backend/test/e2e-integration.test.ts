// Prueba de integración de punta a punta simulando el módulo Android (Kotlin) contra el backend real
// (HTTP + WebSocket + SQLite en archivo con WAL):
//   alta escuela/aula/alumno → ticket QR → enrolamiento con prueba de posesión → WS con desafío →
//   tutores/docentes y dos llaves → hora firmada con nonce → bloqueo/acuse/ACCESSIBILITY_OFF →
//   revocación/anti-rollback → desbloqueo → re-enrolamiento en otro teléfono (cierre 4004) →
//   validaciones de robustez y límite de /api/auth.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, sign as cryptoSign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { b64uEncode } from '../../core/src/base64url.ts';
import { signJws } from '../../core/src/jws.ts';
import { jwkThumbprint } from '../../core/src/jwk.ts';
import { NONCE_RE } from '../../core/src/schema.ts';
import { beginTimeSync, createDeviceState, decide, ingest, observe } from '../../core/src/engine.ts';
import type { Json } from '../../core/src/canonical-json.ts';
import type { Decision, DeviceState, Enrollment, Env } from '../../core/src/types.ts';
import { startServer, type RunningServer } from '../src/app.ts';
import { challengeText } from '../src/crypto/es256.ts';
import { CLOSE, type AckReason } from '../src/ws-protocol.ts';
import { createTestKey, signText, testSecrets, TestSocket, type TestKey } from './helpers.ts';

/** Emula DeviceKey.sign (DER de SHA256withECDSA convertido manualmente a IEEE P1363 r||s). */
function signDerThenP1363(key: TestKey, text: string): string {
  const der = cryptoSign('sha256', Buffer.from(text, 'utf8'), { key: key.privateKey, dsaEncoding: 'der' });
  assert.equal(der[0], 0x30);
  let pos = 2;
  const out = Buffer.alloc(64);
  for (let part = 0; part < 2; part++) {
    assert.equal(der[pos], 0x02);
    const len = der[pos + 1]!;
    pos += 2;
    let slice = der.subarray(pos, pos + len);
    if (slice.length === 33 && slice[0] === 0) slice = slice.subarray(1);
    assert.ok(slice.length <= 32);
    slice.copy(out, part * 32 + (32 - slice.length));
    pos += len;
  }
  assert.equal(pos, der.length);
  return b64uEncode(out);
}

/** Emula Platform.ack del módulo Android con el esquema cerrado del WebSocket. */
function buildAck(decision: Decision, accessibilityEnabled: boolean) {
  const accessibilityOff = !accessibilityEnabled;
  const locked = decision.locked && !accessibilityOff;
  const reason: AckReason = accessibilityOff ? 'ACCESSIBILITY_OFF' : decision.reason;
  return {
    type: 'ack' as const,
    locked,
    reason,
    lockedUntil: locked ? decision.lockedUntil : null,
    quality: decision.clock.quality,
  };
}

let tmpDir: string;
let server: RunningServer;
let base: string;
let wsUrl: string;

before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'aulafoco-e2e-'));
  server = await startServer({
    secrets: testSecrets(),
    dbPath: join(tmpDir, 'af-e2e.db'),
    port: 0,
    corsOrigins: ['http://localhost:5173'],
  });
  base = `http://127.0.0.1:${server.port}/api`;
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
});

after(async () => {
  await server.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

async function http(method: string, path: string, body?: unknown, token?: string, headers?: Record<string, string>) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}

async function login(role: 'guardian' | 'teacher', schoolId: string, scopeId: string, subjectId: string, key: TestKey): Promise<string> {
  const ch = await http('POST', '/auth/challenge', {});
  assert.equal(ch.status, 200);
  const res = await http('POST', '/auth/login', {
    challengeId: ch.body.challengeId,
    role,
    schoolId,
    scopeId,
    subjectId,
    sig: signText(key, challengeText.operator(ch.body.nonce, role, schoolId, scopeId, subjectId)),
  });
  assert.equal(res.status, 200);
  return res.body.token;
}

async function connectPhone(key: TestKey): Promise<{ socket: TestSocket; tokens: string[] }> {
  const socket = new TestSocket(wsUrl);
  const challenge = await socket.message('challenge');
  assert.equal(challenge.v, 1);
  assert.match(challenge.nonce, NONCE_RE);
  socket.send({
    type: 'auth',
    deviceId: key.kid,
    sig: signDerThenP1363(key, challengeText.ws(challenge.nonce)),
  });
  const sync = await socket.message('sync');
  assert.ok(Array.isArray(sync.tokens));
  return { socket, tokens: sync.tokens as string[] };
}

async function waitForToken(socket: TestSocket, fromIndex: number): Promise<string> {
  const msg = await socket.until(() => {
    for (let i = fromIndex; i < socket.messages.length; i++) {
      if (socket.messages[i]?.type === 'token') return socket.messages[i];
    }
    return null;
  });
  return msg.token as string;
}

test('integración completa teléfono ↔ backend ↔ tutor ↔ docente (dos llaves, acuses, hora firmada y re-enrolamiento)', async () => {
  const schoolId = 'esc-e2e';
  const classroomId = 'aula-e2e';

  // 1. Alta escuela y verificación de que nunca se exponen claves privadas.
  const createSchool = await http('POST', '/schools', { id: schoolId, name: 'Escuela Integración' });
  assert.equal(createSchool.status, 200);
  const schoolInfo = await http('GET', `/schools/${schoolId}`);
  assert.equal(schoolInfo.status, 200);
  const schoolText = JSON.stringify(schoolInfo.body);
  assert.ok(!schoolText.includes('"d"'));
  assert.ok(!/private/i.test(schoolText));

  // 2. Alta aula y alumno (el ID interno no se persiste; solo seudónimo).
  assert.equal((await http('POST', `/schools/${schoolId}/classrooms`, { classroomId, name: '4to Año A' })).status, 200);
  const studentRes = await http('POST', `/schools/${schoolId}/students`, { internalId: 'legajo-e2e-1' });
  assert.equal(studentRes.status, 200);
  const studentId = studentRes.body.studentId as string;
  assert.match(studentId, /^s[A-Za-z0-9_-]{22}$/);

  // 3. Ticket QR presencial y enrolamiento del teléfono #1 con firma DER→P1363.
  const ticketRes = await http('POST', `/schools/${schoolId}/students/${studentId}/enrollment-tickets`, {});
  assert.equal(ticketRes.status, 200);
  const qr = JSON.parse(ticketRes.body.qrData);
  assert.equal(qr.v, 1);
  assert.equal(qr.schoolId, schoolId);
  assert.equal(qr.studentId, studentId);

  const phone1 = createTestKey();
  const enroll1 = await http('POST', '/enroll', {
    schoolId: qr.schoolId,
    studentId: qr.studentId,
    ticket: qr.ticket,
    deviceKey: phone1.pub,
    proof: signDerThenP1363(phone1, challengeText.enroll(qr.schoolId, qr.studentId, qr.ticket)),
  });
  assert.equal(enroll1.status, 200);
  const enrollment: Enrollment = enroll1.body.enrollment;
  assert.equal(enrollment.deviceId, phone1.kid);
  assert.equal(jwkThumbprint(enrollment.schoolKey), schoolInfo.body.school.schoolKid);
  assert.equal(jwkThumbprint(enrollment.timeKey), schoolInfo.body.school.timeKid);

  // El mismo ticket no sirve una segunda vez.
  const reuse = await http('POST', '/enroll', {
    schoolId,
    studentId,
    ticket: qr.ticket,
    deviceKey: phone1.pub,
    proof: signDerThenP1363(phone1, challengeText.enroll(schoolId, studentId, qr.ticket)),
  });
  assert.equal(reuse.status, 403);

  // 4. Teléfono #1 abre WebSocket con desafío firmado.
  const conn1 = await connectPhone(phone1);
  let monoMs = 10_000;
  const nowEnv = (deltaMono = 0): Env => {
    monoMs += deltaMono;
    return { monoMs, bootId: 'boot-1', wallMs: Date.now(), autoTime: true };
  };
  let state: DeviceState = observe(createDeviceState(enrollment), nowEnv());
  for (const tok of conn1.tokens) {
    // El padrón inicial con 0 tutores es rechazado por el núcleo (SCHEMA) hasta que se registre un tutor.
    const out = ingest(state, nowEnv(10), tok);
    state = out.state;
  }
  assert.equal(state.guardianRoster, null);

  // 5. Registrar tutor y docente, e inscribir al alumno en el aula. El teléfono recibe cada padrón por WS.
  const tutor = createTestKey();
  const teacher = createTestKey();

  let cursor = conn1.socket.messages.length;
  assert.equal(
    (await http('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: 'tutor-1', publicJwk: tutor.pub, status: 'active' })).status,
    200,
  );
  const guardianRosterToken = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  const ingGuardianRoster = ingest(state, nowEnv(50), guardianRosterToken);
  assert.equal(ingGuardianRoster.result.ok, true);
  assert.equal(ingGuardianRoster.result.effect, 'roster-updated');
  state = ingGuardianRoster.state;

  assert.equal(
    (await http('POST', `/schools/${schoolId}/classrooms/${classroomId}/teachers`, { tid: 'doc-1', publicJwk: teacher.pub })).status,
    200,
  );
  assert.equal(
    (await http('POST', `/schools/${schoolId}/classrooms/${classroomId}/students`, { studentId })).status,
    200,
  );
  const classRosterToken = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  const ingClassRoster = ingest(state, nowEnv(50), classRosterToken);
  assert.equal(ingClassRoster.result.ok, true);
  assert.equal(ingClassRoster.result.effect, 'classroom-updated');
  state = ingClassRoster.state;

  // 6. Hora firmada con nonce de 128 bits (como EnforcementService.timeSync).
  const nonce = b64uEncode(randomBytes(16));
  const syncEnv = nowEnv(100);
  state = beginTimeSync(state, syncEnv, nonce);
  const timeRes = await http('POST', '/time-sync', { schoolId, nonce });
  assert.equal(timeRes.status, 200);
  const ingTime = ingest(state, nowEnv(20), timeRes.body.token);
  assert.equal(ingTime.result.ok, true);
  assert.equal(ingTime.result.effect, 'time-anchored');
  state = ingTime.state;
  assert.equal(decide(state, nowEnv(10)).clock.quality, 'synced');

  // 7. Sesiones de tutor y docente (roles aislados).
  const guardianToken = await login('guardian', schoolId, studentId, 'tutor-1', tutor);
  const teacherToken = await login('teacher', schoolId, classroomId, 'doc-1', teacher);

  const readStatus = async () => {
    const r = await http('GET', `/schools/${schoolId}/classrooms/${classroomId}/status`, undefined, teacherToken);
    assert.equal(r.status, 200);
    return r.body.acks.find((a: any) => a.studentId === studentId);
  };
  const sendAck = async (accessibilityEnabled: boolean, expectedReason: AckReason) => {
    const dec = decide(state, nowEnv(10));
    const ack = buildAck(dec, accessibilityEnabled);
    assert.equal(ack.reason, expectedReason);
    conn1.socket.send(ack);
    for (let i = 0; i < 40; i++) {
      const st = await readStatus();
      if (st?.reason === expectedReason && st?.locked === ack.locked) return st;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`El docente no vio ${expectedReason} en status`);
  };

  // 8. Dos llaves: orden lock SIN autorización del tutor → NO_AUTHORIZATION.
  const baseNow = Date.now();
  const lockToken = signJws(
    'af-cmd+jws',
    teacher.kid,
    {
      v: 1,
      cmdId: 'cmd-e2e-lock-1',
      schoolId,
      classroomId,
      tid: 'doc-1',
      action: 'lock',
      sessionId: 'ses-e2e-1',
      iat: baseNow,
      exp: baseNow + 3_600_000,
    } as unknown as Json,
    teacher.privateKey,
  );
  assert.equal((await http('POST', '/commands', { token: lockToken }, guardianToken)).status, 403);
  assert.equal((await http('POST', '/commands', { token: lockToken }, teacherToken)).status, 200);
  const wsLock = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  const ingLock = ingest(state, nowEnv(10), wsLock);
  assert.equal(ingLock.result.ok, true);
  assert.equal(ingLock.result.effect, 'session-started');
  state = ingLock.state;
  const ackNoAuth = await sendAck(true, 'NO_AUTHORIZATION');
  assert.equal(ackNoAuth.locked, false);
  assert.equal(ackNoAuth.quality, 'synced');

  // 9. Tutor autoriza (Llave 1) → ambas llaves coinciden → LOCKED.
  const grant1 = signJws(
    'af-grant+jws',
    tutor.kid,
    {
      v: 1,
      gid: 'tutor-1',
      schoolId,
      studentId,
      seq: 1,
      iat: baseNow,
      validFrom: baseNow - 60_000,
      validUntil: baseNow + 7_200_000,
      windows: [[baseNow - 60_000, baseNow + 7_200_000]],
    } as unknown as Json,
    tutor.privateKey,
  );
  assert.equal((await http('POST', '/grants', { token: grant1 }, teacherToken)).status, 403);
  assert.equal((await http('POST', '/grants', { token: grant1 }, guardianToken)).status, 200);
  const wsGrant1 = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  const ingGrant1 = ingest(state, nowEnv(10), wsGrant1);
  assert.equal(ingGrant1.result.ok, true);
  state = ingGrant1.state;
  const ackLocked = await sendAck(true, 'LOCKED');
  assert.equal(ackLocked.locked, true);
  assert.equal(ackLocked.lockedUntil, baseNow + 3_600_000);

  // 10. Apagar accesibilidad → docente ve ACCESSIBILITY_OFF inmediatamente.
  const ackA11yOff = await sendAck(false, 'ACCESSIBILITY_OFF');
  assert.equal(ackA11yOff.locked, false);
  assert.equal(ackA11yOff.lockedUntil, null);

  // Restaurar accesibilidad → vuelve a reportar LOCKED.
  await sendAck(true, 'LOCKED');

  // 11. Revocación del tutor en igual seq gana sobre grant; reenvío de grant viejo no sobrescribe ni difunde.
  const revoke1 = signJws(
    'af-revoke+jws',
    tutor.kid,
    { v: 1, gid: 'tutor-1', schoolId, studentId, seq: 1, iat: baseNow + 1000 } as unknown as Json,
    tutor.privateKey,
  );
  assert.equal((await http('POST', '/revocations', { token: revoke1 }, guardianToken)).status, 200);
  const wsRevoke = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  const ingRevoke = ingest(state, nowEnv(10), wsRevoke);
  assert.equal(ingRevoke.result.ok, true);
  state = ingRevoke.state;
  await sendAck(true, 'REVOKED_BY_GUARDIAN');

  // Reintentar grant1 (seq 1) tras revocación seq 1: el backend lo acepta como no-op pero NO lo reenvía ni pisa la revocación.
  assert.equal((await http('POST', '/grants', { token: grant1 }, guardianToken)).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(conn1.socket.messages.length, cursor, 'no se debe reenviar un grant superado por revocación');
  assert.ok(server.ctx.db.getGuardianStatementsForStudent(schoolId, studentId).includes(revoke1));

  // 12. Re-autorización con seq 2 → vuelve a bloquear; docente desbloquea sesión exacta → NO_SESSION.
  const grant2 = signJws(
    'af-grant+jws',
    tutor.kid,
    {
      v: 1,
      gid: 'tutor-1',
      schoolId,
      studentId,
      seq: 2,
      iat: baseNow + 2000,
      validFrom: baseNow - 60_000,
      validUntil: baseNow + 7_200_000,
      windows: [[baseNow - 60_000, baseNow + 7_200_000]],
    } as unknown as Json,
    tutor.privateKey,
  );
  assert.equal((await http('POST', '/grants', { token: grant2 }, guardianToken)).status, 200);
  const wsGrant2 = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  state = ingest(state, nowEnv(10), wsGrant2).state;
  await sendAck(true, 'LOCKED');

  const unlockToken = signJws(
    'af-cmd+jws',
    teacher.kid,
    {
      v: 1,
      cmdId: 'cmd-e2e-unlock-1',
      schoolId,
      classroomId,
      tid: 'doc-1',
      action: 'unlock',
      sessionId: 'ses-e2e-1',
      iat: baseNow + 3000,
    } as unknown as Json,
    teacher.privateKey,
  );
  assert.equal((await http('POST', '/commands', { token: unlockToken }, teacherToken)).status, 200);
  const wsUnlock = await waitForToken(conn1.socket, cursor);
  cursor = conn1.socket.messages.length;
  state = ingest(state, nowEnv(10), wsUnlock).state;
  await sendAck(true, 'NO_SESSION');

  // 13. Re-enrolamiento en otro teléfono: el primero recibe 4004, no puede reconectar, y el acuse viejo se limpia.
  const ticket2 = (await http('POST', `/schools/${schoolId}/students/${studentId}/enrollment-tickets`, {})).body.ticket;
  const phone2 = createTestKey();
  const enroll2 = await http('POST', '/enroll', {
    schoolId,
    studentId,
    ticket: ticket2,
    deviceKey: phone2.pub,
    proof: signDerThenP1363(phone2, challengeText.enroll(schoolId, studentId, ticket2)),
  });
  assert.equal(enroll2.status, 200);
  assert.equal((await conn1.socket.closedWith()).code, CLOSE.DEVICE_REVOKED);

  const oldDirect = new TestSocket(wsUrl);
  const oldCh = await oldDirect.message('challenge');
  oldDirect.send({ type: 'auth', deviceId: phone1.kid, sig: signDerThenP1363(phone1, challengeText.ws(oldCh.nonce)) });
  assert.equal((await oldDirect.closedWith()).code, CLOSE.AUTH_FAILED);

  const statusAfterReenroll = await readStatus();
  assert.equal(statusAfterReenroll.deviceEnrolled, true);
  assert.equal(statusAfterReenroll.locked, null, 'el acuse del teléfono viejo se limpia al re-enrolar');

  const conn2 = await connectPhone(phone2);
  assert.ok(conn2.tokens.includes(grant2));
  assert.ok(conn2.tokens.includes(unlockToken));
  conn2.socket.ws.close();
});

test('robustez HTTP: validaciones estrictas, códigos 400/404/409/413, cero PII, JSON uniforme y CORS', async () => {
  const schoolId = 'esc-rob';
  const classroomId = 'aula-rob';
  await http('POST', '/schools', { id: schoolId, name: 'Escuela Robustez' });
  await http('POST', `/schools/${schoolId}/classrooms`, { classroomId, name: 'Aula 1' });
  const studentId = (await http('POST', `/schools/${schoolId}/students`, { internalId: 'leg-rob' })).body.studentId as string;

  // Cuerpos JSON inválidos o no-objeto -> 400 (nunca 500).
  assert.equal((await http('POST', '/schools', 'null')).status, 400);
  assert.equal((await http('POST', '/schools', '[]')).status, 400);
  assert.equal((await http('POST', '/schools', '{roto')).status, 400);
  assert.equal((await http('POST', '/time-sync', 'null')).status, 400);
  assert.equal((await http('POST', '/time-sync', { schoolId, nonce: ['a'.repeat(16)] })).status, 400);

  // Nombres institucionales inválidos.
  assert.equal((await http('POST', '/schools', { id: 'esc-bad', name: '   ' })).status, 400);
  assert.equal((await http('POST', '/schools', { id: 'esc-bad', name: 'a'.repeat(121) })).status, 400);
  assert.equal((await http('POST', '/schools', { id: 'esc-bad', name: 'abc\ndef' })).status, 400);
  assert.equal((await http('POST', `/schools/${schoolId}/classrooms`, { classroomId: 'aula-bad', name: 123 })).status, 400);

  // Entidades ausentes -> 404 consistente.
  assert.equal((await http('POST', '/schools/no-existe/students', { internalId: 'x' })).status, 404);
  assert.equal((await http('POST', '/schools/no-existe/classrooms', { classroomId: 'a1' })).status, 404);
  assert.equal((await http('POST', `/schools/${schoolId}/students/no-existe/guardians`, { gid: 'g1', publicJwk: createTestKey().pub })).status, 404);
  assert.equal((await http('POST', `/schools/${schoolId}/classrooms/no-existe/students`, { studentId })).status, 404);
  assert.equal((await http('GET', '/ruta-inexistente')).status, 404);

  // Campos personales en español o con mayúsculas -> 400.
  assert.equal((await http('POST', `/schools/${schoolId}/students`, { internalId: 'x1', Nombre: 'Ana' })).status, 400);
  assert.equal((await http('POST', `/schools/${schoolId}/students`, { internalId: 'x2', telefono: '123' })).status, 400);

  // status inválido en tutor -> 400 (no se convierte en active en silencio).
  const g1 = createTestKey();
  assert.equal(
    (await http('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: 'g1', publicJwk: g1.pub, status: 'suspend' })).status,
    400,
  );
  assert.equal(
    (await http('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: 'g1', publicJwk: g1.pub, status: 'active' })).status,
    200,
  );

  // Clave duplicada en otro tutor/docente -> 409; tope de 8 tutores -> 409.
  assert.equal(
    (await http('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: 'g2', publicJwk: g1.pub })).status,
    409,
  );
  for (let i = 2; i <= 8; i++) {
    assert.equal(
      (await http('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: `g${i}`, publicJwk: createTestKey().pub })).status,
      200,
    );
  }
  assert.equal(
    (await http('POST', `/schools/${schoolId}/students/${studentId}/guardians`, { gid: 'g9', publicJwk: createTestKey().pub })).status,
    409,
  );

  const t1 = createTestKey();
  assert.equal((await http('POST', `/schools/${schoolId}/classrooms/${classroomId}/teachers`, { tid: 't1', publicJwk: t1.pub })).status, 200);
  assert.equal((await http('POST', `/schools/${schoolId}/classrooms/${classroomId}/teachers`, { tid: 't2', publicJwk: t1.pub })).status, 409);

  // cmdId duplicado con contenido distinto -> 409; reenvío idéntico -> 200.
  const tSession = await login('teacher', schoolId, classroomId, 't1', t1);
  const now = Date.now();
  const cmdA = signJws(
    'af-cmd+jws',
    t1.kid,
    { v: 1, cmdId: 'cmd-dup', schoolId, classroomId, tid: 't1', action: 'lock', sessionId: 'ses-a', iat: now, exp: now + 60_000 } as unknown as Json,
    t1.privateKey,
  );
  const cmdB = signJws(
    'af-cmd+jws',
    t1.kid,
    { v: 1, cmdId: 'cmd-dup', schoolId, classroomId, tid: 't1', action: 'lock', sessionId: 'ses-b', iat: now, exp: now + 60_000 } as unknown as Json,
    t1.privateKey,
  );
  assert.equal((await http('POST', '/commands', { token: cmdA }, tSession)).status, 200);
  assert.equal((await http('POST', '/commands', { token: cmdA }, tSession)).status, 200);
  assert.equal((await http('POST', '/commands', { token: cmdB }, tSession)).status, 409);
  assert.equal((await http('POST', '/commands', 'null', tSession)).status, 400);

  // Límite de tamaño de cuerpo (> 128 KB) -> 413 JSON.
  const huge = await http('POST', '/schools', JSON.stringify({ id: 'esc-huge', name: 'x'.repeat(140_000) }));
  assert.equal(huge.status, 413);
  assert.equal(huge.body.ok, false);

  // CORS permitido para origen configurado y no reflejado para origen ajeno.
  const allowed = await http('GET', '/schools', undefined, undefined, { Origin: 'http://localhost:5173' });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const denied = await http('GET', '/schools', undefined, undefined, { Origin: 'https://evil.example' });
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('rate limit de /api/auth devuelve 429 con Retry-After al agotar la ráfaga', async () => {
  const rlServer = await startServer({ secrets: testSecrets(), dbPath: ':memory:', port: 0 });
  try {
    let saw429 = false;
    let retryAfter: string | null = null;
    for (let i = 0; i < 25; i++) {
      const res = await fetch(`http://127.0.0.1:${rlServer.port}/api/auth/challenge`, { method: 'POST' });
      if (res.status === 429) {
        saw429 = true;
        retryAfter = res.headers.get('retry-after');
        const body = (await res.json()) as any;
        assert.equal(body.ok, false);
        break;
      }
    }
    assert.equal(saw429, true);
    assert.ok(retryAfter && Number(retryAfter) > 0);
  } finally {
    await rlServer.close();
  }
});
