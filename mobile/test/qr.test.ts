import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectEnrollmentDraft,
  isCleartextUrl,
  normalizeServerUrl,
  parseEnrollmentQr,
  QrError,
  resolveEnrollmentInput,
} from '../src/qr.ts';

const ticket = 'A'.repeat(31) + 'b';

test('QR válido, con y sin URL', () => {
  const qr = parseEnrollmentQr(
    JSON.stringify({ v: 1, schoolId: 'escuela-demo', studentId: 'sY3M_dmjdvIcfcDkr2cbSlg', ticket, url: 'http://192.0.2.10:5173/' }),
  );
  assert.deepEqual(qr, {
    schoolId: 'escuela-demo',
    studentId: 'sY3M_dmjdvIcfcDkr2cbSlg',
    ticket,
    url: 'http://192.0.2.10:5173',
  });
  assert.equal(parseEnrollmentQr(JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket })).url, null);
});

test('QR inválidos', () => {
  const bad = [
    '',
    '   ',
    'no es json',
    '[]',
    JSON.stringify({ v: 2, schoolId: 'e', studentId: 's', ticket }),
    JSON.stringify({ v: 1, schoolId: '../e', studentId: 's', ticket }),
    JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket: 'corto' }),
    JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket, url: 'javascript:alert(1)' }),
    JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket, url: 'http://192.0.2.10:5173?foo=1' }),
    // El formato viejo (deviceId elegido a mano, sin ticket) ya no sirve.
    JSON.stringify({ deviceId: 'celular-1', studentId: 's', schoolId: 'e', schoolKey: {}, timeKey: {} }),
  ];
  for (const text of bad) assert.throws(() => parseEnrollmentQr(text), QrError, text);
});

test('normalizeServerUrl valida esquema y formato', () => {
  assert.equal(normalizeServerUrl('  HTTP://192.0.2.10:5173/// '), 'http://192.0.2.10:5173');
  assert.equal(normalizeServerUrl('https://escuela.ejemplo/aula/'), 'https://escuela.ejemplo/aula');
  assert.throws(() => normalizeServerUrl(''), QrError);
  assert.throws(() => normalizeServerUrl('192.0.2.10:5173'), QrError);
  assert.throws(() => normalizeServerUrl('ftp://192.0.2.10'), QrError);
  assert.throws(() => normalizeServerUrl('http://192.0.2.10:5173 con espacio'), QrError);
  assert.throws(() => normalizeServerUrl('http://192.0.2.10:5173?x=1'), QrError);
});

test('resolveEnrollmentInput prioriza la URL del QR y valida la manual', () => {
  const withUrl = resolveEnrollmentInput(
    JSON.stringify({ v: 1, schoolId: 'escuela-demo', studentId: 's1', ticket, url: 'https://escuela.local/' }),
    'http://ignorada.local',
  );
  assert.equal(withUrl.serverUrl, 'https://escuela.local');

  const withoutUrl = resolveEnrollmentInput(
    JSON.stringify({ v: 1, schoolId: 'escuela-demo', studentId: 's1', ticket }),
    ' http://192.0.2.10:3000/ ',
  );
  assert.equal(withoutUrl.serverUrl, 'http://192.0.2.10:3000');

  assert.throws(
    () => resolveEnrollmentInput(JSON.stringify({ v: 1, schoolId: 'escuela-demo', studentId: 's1', ticket }), ''),
    QrError,
  );
});

test('inspectEnrollmentDraft no lanza errores', () => {
  assert.deepEqual(inspectEnrollmentDraft(''), { valid: false, hasUrl: false, url: null });
  assert.deepEqual(inspectEnrollmentDraft('{mal'), { valid: false, hasUrl: false, url: null });
  assert.deepEqual(
    inspectEnrollmentDraft(JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket })),
    { valid: true, hasUrl: false, url: null },
  );
  assert.deepEqual(
    inspectEnrollmentDraft(JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket, url: 'http://192.0.2.10:5173/' })),
    { valid: true, hasUrl: true, url: 'http://192.0.2.10:5173' },
  );
});

test('isCleartextUrl detecta http:// sin distinguir mayúsculas', () => {
  assert.equal(isCleartextUrl('http://192.0.2.10:5173'), true);
  assert.equal(isCleartextUrl('HTTP://escuela.local'), true);
  assert.equal(isCleartextUrl('  Http://localhost:3000/ '), true);
  assert.equal(isCleartextUrl('https://escuela.ejemplo'), false);
  assert.equal(isCleartextUrl('HTTPS://192.0.2.10:5173'), false);
  assert.equal(isCleartextUrl(''), false);
  assert.equal(isCleartextUrl('192.0.2.10:5173'), false);
});
