import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnrollmentQr, QrError } from '../src/qr.ts';

const ticket = 'A'.repeat(31) + 'b';

test('QR válido, con y sin URL', () => {
  const qr = parseEnrollmentQr(JSON.stringify({ v: 1, schoolId: 'escuela-demo', studentId: 'sY3M_dmjdvIcfcDkr2cbSlg', ticket, url: 'http://192.168.0.10:5173/' }));
  assert.deepEqual(qr, { schoolId: 'escuela-demo', studentId: 'sY3M_dmjdvIcfcDkr2cbSlg', ticket, url: 'http://192.168.0.10:5173' });
  assert.equal(parseEnrollmentQr(JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket })).url, null);
});

test('QR inválidos', () => {
  const bad = [
    'no es json',
    '[]',
    JSON.stringify({ v: 2, schoolId: 'e', studentId: 's', ticket }),
    JSON.stringify({ v: 1, schoolId: '../e', studentId: 's', ticket }),
    JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket: 'corto' }),
    JSON.stringify({ v: 1, schoolId: 'e', studentId: 's', ticket, url: 'javascript:alert(1)' }),
    // El formato viejo (deviceId elegido a mano, sin ticket) ya no sirve.
    JSON.stringify({ deviceId: 'celular-1', studentId: 's', schoolId: 'e', schoolKey: {}, timeKey: {} }),
  ];
  for (const text of bad) assert.throws(() => parseEnrollmentQr(text), QrError, text);
});
