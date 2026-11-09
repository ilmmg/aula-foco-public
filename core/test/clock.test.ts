import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  advanceClock,
  applyTimeAttestation,
  beginSync,
  classifyBoot,
  driftAllowance,
  EMPTY_CLOCK,
  readClock,
  validateEnv,
} from '../src/clock.ts';
import { DEFAULT_POLICY, resolvePolicy } from '../src/policy.ts';
import type { ClockState, Env } from '../src/types.ts';
import { MINUTE, SECOND, mon } from './helpers.ts';

const P = DEFAULT_POLICY;
const T = mon(8);
const M0 = 3_600_000; // el teléfono lleva 1 h encendido

function env(monoMs: number, wallMs: number, bootId = 'b1', autoTime: boolean | null = true): Env {
  return { monoMs, wallMs, bootId, autoTime };
}

/**
 * Sincronización precisa: pedido en mono M0, el servidor firma t = T a mitad de camino y la respuesta
 * llega en M0 + 100, cuando la hora real es T + 50. `wallOffset` es el reloj del sistema respecto de T.
 */
function synced(wallOffset = 50, policy = P): ClockState {
  let c = advanceClock(EMPTY_CLOCK, env(M0, T - 100 + wallOffset), policy);
  c = beginSync(c, env(M0, T - 100 + wallOffset), 'nonce-de-prueba-0001');
  c = advanceClock(c, env(M0 + 100, T + wallOffset), policy);
  return applyTimeAttestation(c, env(M0 + 100, T + wallOffset), { v: 1, t: T, nonce: 'nonce-de-prueba-0001' }, policy);
}

describe('deriva', () => {
  test('⌈Δ·ppm/10⁶⌉ exacto, sin desbordar', () => {
    assert.equal(driftAllowance(0, 200), 0);
    assert.equal(driftAllowance(1, 200), 1);
    assert.equal(driftAllowance(5_000, 200), 1);
    assert.equal(driftAllowance(5_000_000, 200), 1_000);
    assert.equal(driftAllowance(5_000_001, 200), 1_001);
    assert.equal(driftAllowance(16_204_900, 200), 3_241);
    assert.equal(driftAllowance(2 ** 40, 10_000), 10_995_116_278);
  });
});

describe('Env', () => {
  test('valida monoMs, bootId y autoTime; el reloj del sistema se acota, no se rechaza', () => {
    assert.equal(validateEnv(env(0, 0)), null);
    assert.equal(validateEnv(env(-1, 0)), 'monoMs debe ser un entero en [0, 1099511627776]');
    assert.notEqual(validateEnv(env(2 ** 40 + 1, 0)), null);
    assert.notEqual(validateEnv(env(0, 0, '')), null);
    assert.notEqual(validateEnv(env(0, 0, 'con espacio')), null);
    assert.notEqual(validateEnv(env(0, 0, 'b'.repeat(129))), null);
    assert.equal(validateEnv(env(0, -5_000)), null);
  });
});

describe('sincronización', () => {
  test('la ida y vuelta acota la hora real: [t, t + rtt]', () => {
    const c = synced();
    const r = readClock(c, env(M0 + 100, T + 50), P);
    assert.deepEqual([r.lo, r.hi, r.now, r.quality, r.wallTrusted], [T, T + 100, T + 50, 'synced', true]);
    assert.equal(c.wallStatus, 'verified');
    assert.equal(c.wallVerifiedBootId, 'b1');
  });

  test('el reloj del sistema se verifica hasta t + rtt/2 + tolerancia', () => {
    assert.equal(synced(50 + 5_000).wallStatus, 'verified');
    assert.equal(synced(50 + 5_001).wallStatus, 'tampered');
    assert.equal(synced(-5_000).wallStatus, 'verified');
    assert.equal(synced(-5_001).wallStatus, 'tampered');
  });

  test('una atestación vieja sin nonce no atrasa la cota inferior', () => {
    const c = applyTimeAttestation(synced(), env(M0 + 100, T + 50), { v: 1, t: T - 3_600_000 }, P);
    assert.equal(readClock(c, env(M0 + 100, T + 50), P).lo, T);
  });

  test('una respuesta precisa que contradice la cota inferior se ignora y consume el nonce', () => {
    let c = beginSync(synced(), env(M0 + 100, T + 50), 'nonce-de-prueba-0002');
    c = applyTimeAttestation(c, env(M0 + 200, T + 150), { v: 1, t: T - 3_600_000, nonce: 'nonce-de-prueba-0002' }, P);
    const r = readClock(c, env(M0 + 200, T + 150), P);
    assert.equal(r.lo, T + 100 - 1);
    assert.equal(r.hi, T + 200 + 1);
    assert.equal(c.pendingSync, null);
    assert.equal(c.wallStatus, 'verified');
  });

  test('un nonce que no se pidió no da cota superior', () => {
    let c = advanceClock(EMPTY_CLOCK, env(M0, T), P);
    c = applyTimeAttestation(c, env(M0, T), { v: 1, t: T, nonce: 'nonce-desconocido-0001' }, P);
    const r = readClock(c, env(M0, T), P);
    assert.deepEqual([r.lo, r.hi, r.quality, r.wallTrusted], [T, null, 'lower-bound', false]);
  });

  test('una ida y vuelta mayor a maxSyncRttMs cuenta solo como cota inferior', () => {
    let c = advanceClock(EMPTY_CLOCK, env(M0, T), P);
    c = beginSync(c, env(M0, T), 'nonce-de-prueba-0003');
    c = advanceClock(c, env(M0 + 11_000, T + 11_000), P);
    c = applyTimeAttestation(c, env(M0 + 11_000, T + 11_000), { v: 1, t: T + 5_000, nonce: 'nonce-de-prueba-0003' }, P);
    const r = readClock(c, env(M0 + 11_000, T + 11_000), P);
    assert.equal(r.hi, null);
    assert.equal(r.lo, T + 5_000);
  });

  test('si el servidor contradice la cota superior, se descarta', () => {
    const c = applyTimeAttestation(synced(), env(M0 + 100, T + 50), { v: 1, t: T + 10_000 }, P);
    const r = readClock(c, env(M0 + 100, T + 50), P);
    assert.deepEqual([r.lo, r.hi], [T + 10_000, null]);
  });
});

describe('monotónico y reinicios', () => {
  test('las cotas avanzan con el monotónico descontando la deriva', () => {
    const elapsed = 3_600_000;
    const c = advanceClock(synced(), env(M0 + 100 + elapsed, T + 50 + elapsed), P);
    const r = readClock(c, env(M0 + 100 + elapsed, T + 50 + elapsed), P);
    assert.equal(r.lo, T + elapsed - 720);
    assert.equal(r.hi, T + 100 + elapsed + 720);
  });

  test('saltos del reloj del sistema: tolerancia fija + deriva acotada a la misma magnitud', () => {
    const c = synced();
    assert.equal(advanceClock(c, env(M0 + 1_100, T + 1_050 + 4_000), P).wallStatus, 'verified');
    assert.equal(advanceClock(c, env(M0 + 1_100, T + 1_050 + 6_000), P).wallStatus, 'tampered');
    // Tras 2 días sin referencia nueva la tolerancia no pasa de 10 s (antes crecía a ~39 s).
    const twoDays = 2 * 86_400_000;
    assert.equal(advanceClock(c, env(M0 + 100 + twoDays, T + 50 + twoDays + 9_000), P).wallStatus, 'verified');
    assert.equal(advanceClock(c, env(M0 + 100 + twoDays, T + 50 + twoDays + 11_000), P).wallStatus, 'tampered');
  });

  test('reinicio: la cota inferior sigue desde la última vista, la superior se pierde', () => {
    let c = advanceClock(synced(), env(M0 + 3_600_100, T + 3_600_050), P); // 1 h después
    const floor = c.lastSeen?.lo as number;
    assert.equal(floor, T + 3_600_000 - 720);
    const trueAfter = T + 3_600_050 + MINUTE + 5_000; // 1 min apagado, 5 s de arranque
    assert.equal(classifyBoot(c, env(5_000, trueAfter, 'b2'), P), 'reboot');
    c = advanceClock(c, env(5_000, trueAfter, 'b2'), P);
    const r = readClock(c, env(5_000, trueAfter, 'b2'), P);
    assert.equal(r.lo, floor + 5_000 - 1);
    assert.ok((r.lo as number) <= trueAfter);
    assert.deepEqual([r.hi, r.quality, r.wallTrusted, r.now], [null, 'degraded', false, r.lo]);
    const lenient = resolvePolicy({ trustWallAfterReboot: true });
    const r2 = readClock(c, env(5_000, trueAfter, 'b2'), lenient);
    assert.deepEqual([r2.quality, r2.now], ['wall-corroborated', trueAfter]);
  });

  test('reinicio con primera lectura tardía: se acreditan como mucho maxBootCreditMs', () => {
    let c = advanceClock(synced(), env(M0 + 100, T + 50), P);
    const floor = c.lastSeen?.lo as number;
    c = advanceClock(c, env(30 * MINUTE, T + 50 + 31 * MINUTE, 'b2'), P);
    const r = readClock(c, env(30 * MINUTE, T + 50 + 31 * MINUTE, 'b2'), P);
    assert.equal(r.lo, floor + 10 * MINUTE - driftAllowance(10 * MINUTE, 200));
  });

  test('lectura vieja en el mismo arranque (≤ 60 s atrás): se ignora, el reloj no cambia', () => {
    const c = advanceClock(synced(), env(M0 + 10_100, T + 10_050), P);
    const stale = advanceClock(c, env(M0 + 9_100, T + 9_050), P);
    assert.equal(stale, c);
    assert.equal(classifyBoot(c, env(M0 + 9_100, T + 9_050), P), 'stale');
  });

  test('cambio de bootId sin reinicio del monotónico: no se acredita el uptime', () => {
    const c = advanceClock(synced(), env(M0 + 10_100, T + 10_050), P);
    const last = c.lastSeen?.lo as number;
    const ambiguous = advanceClock(c, env(M0 + 20_100, T + 20_050, 'b1-otro'), P);
    assert.equal(classifyBoot(c, env(M0 + 20_100, T + 20_050, 'b1-otro'), P), 'ambiguous');
    const r = readClock(ambiguous, env(M0 + 20_100, T + 20_050, 'b1-otro'), P);
    assert.equal(r.lo, last + 10_000 - 2);
    assert.ok((r.lo as number) <= T + 20_050);
    assert.equal(ambiguous.wallStatus, 'verified');
    // Si además el reloj del sistema saltó, se marca.
    const jumped = advanceClock(c, env(M0 + 20_100, T + 20_050 + 60_000, 'b1-otro'), P);
    assert.equal(jumped.wallStatus, 'tampered');
  });

  test('reloj atrasado al arrancar → manipulado', () => {
    let c = advanceClock(synced(), env(M0 + 10_000, T + 9_950), P);
    c = advanceClock(c, env(5_000, T - 3_600_000, 'b2'), P);
    assert.equal(c.wallStatus, 'tampered');
    assert.equal(c.wallVerifiedBootId, null);
  });

  test('tras reiniciar, una cota inferior sin nonce no vuelve a habilitar el reloj (política estricta)', () => {
    let c = advanceClock(synced(), env(M0 + 1_100, T + 1_050), P);
    c = advanceClock(c, env(5_000, T + 70_000, 'b2'), P);
    c = applyTimeAttestation(c, env(5_000, T + 70_000, 'b2'), { v: 1, t: T + 69_000 }, P);
    const r = readClock(c, env(5_000, T + 70_000, 'b2'), P);
    assert.deepEqual([r.quality, r.wallTrusted], ['lower-bound', false]);
  });

  test('riesgo residual con trustWallAfterReboot=true: pasos chicos + reinicios', () => {
    // El alumno adelanta 4 s (bajo la tolerancia de 5 s), reinicia, y repite 10 veces sin red.
    const lenient = resolvePolicy({ trustWallAfterReboot: true });
    for (const policy of [lenient, P]) {
      let c = synced(50, policy);
      let trueTime = T + 50;
      let mono = M0 + 100;
      let wallOffset = 0;
      let boot = 1;
      for (let i = 0; i < 10; i++) {
        wallOffset += 4_000;
        c = advanceClock(c, env(mono, trueTime + wallOffset, `b${boot}`), policy);
        assert.equal(c.wallStatus, 'verified');
        trueTime += 25_000;
        mono = 5_000;
        boot += 1;
        c = advanceClock(c, env(mono, trueTime + wallOffset, `b${boot}`), policy);
        trueTime += 60_000;
        mono += 60_000;
        c = advanceClock(c, env(mono, trueTime + wallOffset, `b${boot}`), policy);
      }
      const r = readClock(c, env(mono, trueTime + wallOffset, `b${boot}`), policy);
      const gained = (r.now as number) - trueTime;
      if (policy.trustWallAfterReboot) assert.equal(gained, 40_000);
      else assert.ok(gained <= 0, `política estricta: ganó ${gained} ms`);
    }
  });

  test('la cota inferior nunca supera la hora real en una secuencia larga de reinicios', () => {
    let c = synced();
    let trueTime = T + 50;
    let mono = M0 + 100;
    for (let i = 0; i < 50; i++) {
      trueTime += 7 * MINUTE + i * SECOND;
      mono += 7 * MINUTE + i * SECOND;
      c = advanceClock(c, env(mono, trueTime, `b${Math.floor(i / 5)}`), P);
      if (i % 5 === 4) {
        trueTime += (i + 1) * SECOND + 5_000;
        mono = 5_000;
      }
      const r = readClock(c, env(mono, trueTime, `b${Math.floor(i / 5)}`), P);
      assert.ok((r.lo as number) <= trueTime, `paso ${i}: lo adelantado ${(r.lo as number) - trueTime} ms`);
    }
  });
});
