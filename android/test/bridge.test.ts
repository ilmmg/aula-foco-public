import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { jwkThumbprint, parsePublicJwk } from '../../core/src/jwk.ts';
import { signJws } from '../../core/src/jws.ts';
import { engineBridge } from '../src/engine-bridge.ts';
import type { Enrollment } from '../../core/src/types.ts';
import type { Json } from '../../core/src/canonical-json.ts';

function createTestKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = parsePublicJwk(publicKey.export({ format: 'jwk' }))!;
  const kid = jwkThumbprint(pub);
  return { privateKey, pub, kid };
}

test('EngineBridge en app de alumno evalúa el core correctamente', async () => {
  const schoolKey = createTestKey();
  const timeKey = createTestKey();

  const enrollment: Enrollment = {
    deviceId: 'test-device-1',
    studentId: 'test-student-1',
    schoolId: 'escuela-test',
    schoolKey: schoolKey.pub,
    timeKey: timeKey.pub,
  };

  try {
    await engineBridge.init(enrollment);

    // Antes de sincronizar hora, reason debe ser NO_TRUSTED_TIME
    const dec1 = await engineBridge.evaluate();
    assert.ok(dec1);
    assert.equal(dec1.locked, false);
    assert.equal(dec1.reason, 'NO_TRUSTED_TIME');

    // Ingestar token de sincronización de hora
    const now = Date.now();
    const timeToken = signJws(
      'af-time+jws',
      timeKey.kid,
      { v: 1, t: now } as unknown as Json,
      timeKey.privateKey,
    );
    await engineBridge.ingestToken(timeToken);

    // Con hora sincronizada pero sin sesiones activas, reason es NO_SESSION
    const dec2 = await engineBridge.evaluate();
    assert.ok(dec2);
    assert.equal(dec2.locked, false);
    assert.equal(dec2.reason, 'NO_SESSION');
  } finally {
    engineBridge.destroy();
  }
});
