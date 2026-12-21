import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEARTEXT_WARNING_TEXT,
  computeRemainingMs,
  formatClockTime,
  formatRemaining,
  getConnectionMeta,
  getPermissionSummary,
  getTimeQualityMeta,
  humanizeEnrollmentError,
  isCleartextUrl,
  PROTECTION_DISABLED_TEXT,
  shortId,
} from '../src/format.ts';

test('getTimeQualityMeta cubre los 5 valores de TimeQuality y uno desconocido', () => {
  assert.equal(getTimeQualityMeta('synced').tone, 'ok');
  assert.equal(getTimeQualityMeta('lower-bound').tone, 'info');
  assert.equal(getTimeQualityMeta('wall-corroborated').tone, 'info');
  assert.equal(getTimeQualityMeta('degraded').tone, 'warn');
  assert.equal(getTimeQualityMeta('none').tone, 'warn');
  assert.equal(getTimeQualityMeta('unexpected-value').tone, 'muted');
});

test('getConnectionMeta cubre los estados reales del enlace', () => {
  assert.equal(getConnectionMeta('connected').tone, 'ok');
  assert.equal(getConnectionMeta('connecting').tone, 'info');
  assert.equal(getConnectionMeta('disconnected').tone, 'warn');
  assert.equal(getConnectionMeta('revoked').tone, 'danger');
  assert.equal(getConnectionMeta(null).tone, 'muted');
  assert.equal(getConnectionMeta('unknown').tone, 'muted');
});

test('computeRemainingMs usa reloj confiable + delta monotónico', () => {
  // Aunque el reloj de pared esté adelantado 2 horas, usa trustedNow + elapsed.
  const until = 1_000_000;
  const trustedNow = 900_000;
  const fakeWallNow = 8_000_000;
  assert.equal(computeRemainingMs(until, trustedNow, 1000, 11_000, fakeWallNow), 90_000);
  // Nunca devuelve negativo.
  assert.equal(computeRemainingMs(until, trustedNow, 1000, 200_000, fakeWallNow), 0);
  // Sin trustedNow, usa el reloj del sistema.
  assert.equal(computeRemainingMs(until, null, 1000, 5000, 950_000), 50_000);
  // Sin until, null.
  assert.equal(computeRemainingMs(null, trustedNow, 1000, 2000, fakeWallNow), null);
});

test('formatRemaining y formatClockTime', () => {
  assert.equal(formatRemaining(null), '');
  assert.equal(formatRemaining(0), 'Finalizando pausa…');
  assert.equal(formatRemaining(42_000), '42 s');
  assert.equal(formatRemaining(5 * 60_000 + 3_000), '5 min 03 s');
  assert.equal(formatRemaining(65 * 60_000), '1 h 05 min');
  assert.equal(formatClockTime(null), '');
  assert.match(formatClockTime(Date.UTC(2026, 0, 1, 13, 0)), /^\d{2}:\d{2}$/);
});

test('shortId y getPermissionSummary', () => {
  assert.equal(shortId(null), '—');
  assert.equal(shortId('escuela-demo', 14), 'escuela-demo');
  assert.equal(shortId('sY3M_dmjdvIcfcDkr2cbSlg', 10), 'sY3M_dmjdv…');

  assert.deepEqual(
    getPermissionSummary({
      enrolled: true,
      accessibilityEnabled: true,
      notificationsEnabled: false,
      batteryOptimizationIgnored: true,
    }),
    { ready: 3, total: 4, allReady: false, missingRecommended: 1 },
  );
  assert.deepEqual(
    getPermissionSummary({
      enrolled: true,
      accessibilityEnabled: true,
      notificationsEnabled: true,
      batteryOptimizationIgnored: true,
    }),
    { ready: 4, total: 4, allReady: true, missingRecommended: 0 },
  );
});

test('humanizeEnrollmentError traduce errores frecuentes sin exponer ruido técnico', () => {
  assert.match(humanizeEnrollmentError('ticket expirado'), /15 minutos/i);
  assert.match(humanizeEnrollmentError('ticket ya usado'), /una sola vez/i);
  assert.match(humanizeEnrollmentError('HTTP 429: too many requests'), /demasiados intentos/i);
  assert.match(humanizeEnrollmentError('Unable to resolve host "escuela.local"'), /Wi-Fi/i);
  assert.match(humanizeEnrollmentError('Failed to connect to /192.0.2.10:3000'), /servidor/i);
  assert.match(humanizeEnrollmentError('java.net.SocketTimeoutException: timeout'), /tardó demasiado/i);
  assert.match(humanizeEnrollmentError('HTTP 503'), /temporal/i);
  assert.equal(humanizeEnrollmentError('El código no es un QR de Aula Foco.'), 'El código no es un QR de Aula Foco.');
  assert.equal(humanizeEnrollmentError(''), 'No se pudo completar el enrolamiento. Intentá de nuevo.');
});

test('re-export de isCleartextUrl y mensajes de protección/TLS', () => {
  assert.equal(isCleartextUrl('http://192.0.2.10:5173'), true);
  assert.equal(isCleartextUrl('https://escuela.ejemplo'), false);
  assert.match(CLEARTEXT_WARNING_TEXT, /HTTPS/);
  assert.match(PROTECTION_DISABLED_TEXT, /PROTECTION_DISABLED/);
});
