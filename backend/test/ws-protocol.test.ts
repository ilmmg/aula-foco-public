// Criterios de salida del Sprint 3 sobre un servidor real (HTTP + WebSocket, base en memoria):
//   - el WebSocket rechaza conexiones sin desafío firmado;
//   - un segundo teléfono para el mismo alumno es rechazado sin QR presencial;
//   - el canal solo acepta los mensajes del esquema cerrado.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, type RunningServer } from '../src/app.ts';
import { challengeText } from '../src/crypto/es256.ts';
import { CLOSE, parseClientMessage } from '../src/ws-protocol.ts';
import { createTestKey, signText, testSecrets, TestSocket, type TestKey } from './helpers.ts';

let server: RunningServer;
let base: string;
let wsUrl: string;
const schoolId = 'esc-ws';
let studentId: string;

before(async () => {
  server = await startServer({ secrets: testSecrets(), dbPath: ':memory:', port: 0, hub: { authTimeoutMs: 300 } });
  base = `http://127.0.0.1:${server.port}/api`;
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  server.ctx.db.createSchool(schoolId, 'Escuela WS');
  studentId = server.ctx.db.createStudent(schoolId, 'legajo-1').studentId;
});

after(() => server.close());

async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function issueTicket(): Promise<string> {
  const res = await post(`/schools/${schoolId}/students/${studentId}/enrollment-tickets`, {});
  assert.equal(res.status, 200);
  return res.body.ticket;
}

async function enroll(key: TestKey, ticket: string) {
  return post('/enroll', {
    schoolId,
    studentId,
    ticket,
    deviceKey: key.pub,
    proof: signText(key, challengeText.enroll(schoolId, studentId, ticket)),
  });
}

async function connect(key: TestKey): Promise<TestSocket> {
  const socket = new TestSocket(wsUrl);
  const challenge = await socket.message('challenge');
  socket.send({ type: 'auth', deviceId: key.kid, sig: signText(key, challengeText.ws(challenge.nonce)) });
  return socket;
}

test('enrolamiento: con ticket y prueba de posesión, la identidad del dispositivo es su clave', async () => {
  const phone = createTestKey();
  const ticket = await issueTicket();

  const noProof = await post('/enroll', { schoolId, studentId, ticket, deviceKey: phone.pub, proof: 'A'.repeat(86) });
  assert.equal(noProof.status, 403, 'una firma que no corresponde a la clave se rechaza');

  const withName = await post('/enroll', { schoolId, studentId, ticket, deviceKey: phone.pub, proof: 'x', name: 'Juan' });
  assert.equal(withName.status, 400, 'campos extra (como un nombre) se rechazan');

  const ok = await enroll(phone, ticket);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.enrollment.deviceId, phone.kid);
  assert.equal(ok.body.enrollment.studentId, studentId);
});

test('un segundo teléfono sin QR presencial nuevo es rechazado', async () => {
  const first = createTestKey();
  const ticket = await issueTicket();
  assert.equal((await enroll(first, ticket)).status, 200);

  const second = createTestKey();
  const reuse = await enroll(second, ticket);
  assert.equal(reuse.status, 403, 'el ticket ya se usó');
  assert.match(reuse.body.error, /QR nuevo/);

  // El segundo teléfono tampoco puede conectarse.
  const socket = await connect(second);
  assert.equal((await socket.closedWith()).code, CLOSE.AUTH_FAILED);
});

test('re-enrolar con un QR nuevo revoca la clave anterior y corta su conexión', async () => {
  const oldPhone = createTestKey();
  assert.equal((await enroll(oldPhone, await issueTicket())).status, 200);
  const oldSocket = await connect(oldPhone);
  await oldSocket.message('sync');

  const newPhone = createTestKey();
  assert.equal((await enroll(newPhone, await issueTicket())).status, 200);
  assert.equal((await oldSocket.closedWith()).code, CLOSE.DEVICE_REVOKED);

  const again = await connect(oldPhone);
  assert.equal((await again.closedWith()).code, CLOSE.AUTH_FAILED, 'la clave vieja ya no autentica');

  const fresh = await connect(newPhone);
  await fresh.message('sync');
  fresh.ws.close();
});

test('el WebSocket rechaza conexiones sin desafío firmado', async () => {
  const phone = createTestKey();
  assert.equal((await enroll(phone, await issueTicket())).status, 200);

  // Sin responder el desafío: se cierra por tiempo.
  const silent = new TestSocket(wsUrl);
  await silent.message('challenge');
  assert.equal((await silent.closedWith()).code, CLOSE.AUTH_TIMEOUT);

  // Un acuse antes de autenticarse.
  const early = new TestSocket(wsUrl);
  await early.message('challenge');
  early.send({ type: 'ack', locked: false, reason: 'NO_SESSION', lockedUntil: null, quality: 'synced' });
  assert.equal((await early.closedWith()).code, CLOSE.PROTOCOL_VIOLATION);

  // Firma de otro desafío (repetición).
  const replay = new TestSocket(wsUrl);
  await replay.message('challenge');
  replay.send({ type: 'auth', deviceId: phone.kid, sig: signText(phone, challengeText.ws('otro-nonce')) });
  assert.equal((await replay.closedWith()).code, CLOSE.AUTH_FAILED);

  // El deviceId en la URL ya no sirve de nada.
  const legacy = new TestSocket(`${wsUrl}?deviceId=${phone.kid}`);
  await legacy.message('challenge');
  assert.equal((await legacy.closedWith()).code, CLOSE.AUTH_TIMEOUT);
});

test('autenticado: sync, acuses con identidad de la clave, y cierre ante mensajes fuera del esquema', async () => {
  const phone = createTestKey();
  assert.equal((await enroll(phone, await issueTicket())).status, 200);
  const socket = await connect(phone);
  const sync = await socket.message('sync');
  assert.ok(Array.isArray(sync.tokens) && sync.tokens.length >= 1, 'incluye al menos el padrón de tutores');

  socket.send({ type: 'ping' });
  await socket.message('pong');

  socket.send({ type: 'ack', locked: false, reason: 'ACCESSIBILITY_OFF', lockedUntil: null, quality: 'degraded' });
  await socket.until(() => server.ctx.db.listStudents(schoolId).length > 0);

  socket.send({ type: 'ack', locked: false, reason: 'NO_SESSION', lockedUntil: null, quality: 'synced', screenshot: 'iVBOR...' });
  assert.equal((await socket.closedWith()).code, CLOSE.PROTOCOL_VIOLATION);
});

test('mensajes binarios o enormes cierran la conexión', async () => {
  const phone = createTestKey();
  assert.equal((await enroll(phone, await issueTicket())).status, 200);

  const binary = await connect(phone);
  await binary.message('sync');
  binary.ws.send(Buffer.from([1, 2, 3]), { binary: true });
  assert.equal((await binary.closedWith()).code, CLOSE.PROTOCOL_VIOLATION);

  const big = await connect(phone);
  await big.message('sync');
  big.send(JSON.stringify({ type: 'ping', pad: 'x'.repeat(2000) }));
  assert.equal((await big.closedWith()).code, CLOSE.PROTOCOL_VIOLATION);

  const huge = await connect(phone);
  await huge.message('sync');
  huge.send('x'.repeat(10_000));
  assert.equal((await huge.closedWith()).code, 1009, 'más de maxPayload: el transporte corta (1009)');
});

test('parseClientMessage: esquema exacto', () => {
  const ok = (v: unknown) => parseClientMessage(JSON.stringify(v), false).ok;
  assert.equal(ok({ type: 'ping' }), true);
  assert.equal(ok({ type: 'ack', locked: true, reason: 'LOCKED', lockedUntil: 1_800_000_000_000, quality: 'synced' }), true);
  assert.equal(ok({ type: 'ack', locked: false, reason: 'PROTECTION_DISABLED', lockedUntil: null, quality: 'none' }), true);

  assert.equal(ok({ type: 'ping', extra: 1 }), false, 'clave extra');
  assert.equal(ok({ type: 'ack', locked: false, reason: 'NO_SESSION', quality: 'synced' }), false, 'falta lockedUntil');
  assert.equal(ok({ type: 'ack', locked: true, reason: 'NO_SESSION', lockedUntil: 1, quality: 'synced' }), false, 'locked sin LOCKED');
  assert.equal(ok({ type: 'ack', locked: true, reason: 'LOCKED', lockedUntil: null, quality: 'synced' }), false, 'LOCKED sin hora');
  assert.equal(ok({ type: 'ack', locked: false, reason: 'Juan salió', lockedUntil: null, quality: 'synced' }), false, 'texto libre');
  assert.equal(ok({ type: 'ack', locked: false, reason: 'NO_SESSION', lockedUntil: null, quality: 'excelente' }), false);
  assert.equal(ok({ type: 'auth', deviceId: 'corto', sig: 'A'.repeat(86) }), false);
  assert.equal(ok({ type: 'screenshot', data: '...' }), false);
  assert.equal(ok([{ type: 'ping' }]), false);
  assert.equal(parseClientMessage('{"type":"ping"}', true).ok, false, 'binario');
  assert.equal(parseClientMessage('no es json', false).ok, false);
});
