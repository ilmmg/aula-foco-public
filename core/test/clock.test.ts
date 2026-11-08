import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { advanceClock, applyTimeAttestation, beginSync, driftAllowance, EMPTY_CLOCK, readClock } from '../src/clock.ts';
import { DEFAULT_POLICY, resolvePolicy } from '../src/policy.ts';
import type { ClockState, Env } from '../src/types.ts';
import { SECOND, mon } from './helpers.ts';

const P = DEFAULT_POLICY;
const T = mon(8);

function env(monoMs: number, wallMs: number, bootId = 'b1', autoTime: boolean | null = true): Env {
  return { monoMs, wallMs, bootId, autoTime };
}

/** Reloj sincronizado con precisión: pedido en mono 1000, respuesta firmada con t=T en mono 1100. */
function synced(wallOffset = 50): ClockState {
  let c = advanceClock(EMPTY_CLOCK, env(1_000, T - 100 + wallOffset), P);
  c = beginSync(c, env(1_000, T - 100 + wallOffset), 'nonce-de-prueba-0001');
  c = advanceClock(c, env(1_100, T + wallOffset), P);
  return applyTimeAttestation(c, env(1_100, T + wallOffset), { v: 1, t: T, nonce: 'nonce-de-prueba-0001' }, P);
}

describe('deriva', () => {
  test('ceil(Δ·ppm/10⁶) con enteros', () => {
    assert.equal(driftAllowance(0, 200), 0);
    assert.equal(driftAllowance(1, 200), 1);
    assert.equal(driftAllowance(5_000, 200), 1);
    assert.equal(driftAllowance(5_000_000, 200), 1_000);
    assert.equal(driftAllowance(5_000_001, 200), 1_001);
    assert.equal(driftAllowance(10 * 86_400_000, 10_000), 8_640_000);
  });
});

describe('sincronización', () => {
  test('la ida y vuelta acota la hora real: [t, t + rtt]', () => {
    const c = synced();
    const r = readClock(c, env(1_100, T + 50), P);
    assert.deepEqual([r.lo, r.hi, r.now, r.quality, r.wallTrusted], [T, T + 100, T + 50, 'synced', true]);
    assert.equal(c.wallStatus, 'verified');
  });

  test('un reloj del sistema fuera de [lo, hi] queda marcado como manipulado', () => {
    const c = synced(2 * 60 * SECOND);
    assert.equal(c.wallStatus, 'tampered');
    const r = readClock(c, env(1_100, T + 120_000), P);
    assert.equal(r.wallTrusted, false);
    assert.equal(r.now, T);
  });

  test('una atestación vieja sin nonce no atrasa la cota inferior', () => {
    const c = applyTimeAttestation(synced(), env(1_100, T + 50), { v: 1, t: T - 3_600_000 }, P);
    assert.equal(readClock(c, env(1_100, T + 50), P).lo, T);
  });

  test('un nonce que no se pidió no da cota superior', () => {
    let c = advanceClock(EMPTY_CLOCK, env(1_000, T), P);
    c = applyTimeAttestation(c, env(1_000, T), { v: 1, t: T, nonce: 'nonce-desconocido-0001' }, P);
    const r = readClock(c, env(1_000, T), P);
    assert.deepEqual([r.lo, r.hi, r.quality, r.wallTrusted], [T, null, 'lower-bound', false]);
  });

  test('una ida y vuelta demasiado larga cuenta solo como cota inferior', () => {
    let c = advanceClock(EMPTY_CLOCK, env(1_000, T), P);
    c = beginSync(c, env(1_000, T), 'nonce-de-prueba-0002');
    c = advanceClock(c, env(40_000, T + 39_000), P);
    c = applyTimeAttestation(c, env(40_000, T + 39_000), { v: 1, t: T + 20_000, nonce: 'nonce-de-prueba-0002' }, P);
    assert.equal(readClock(c, env(40_000, T + 39_000), P).hi, null);
  });

  test('si el servidor contradice la cota superior, se descarta', () => {
    const c = applyTimeAttestation(synced(), env(1_100, T + 50), { v: 1, t: T + 10_000 }, P);
    const r = readClock(c, env(1_100, T + 50), P);
    assert.deepEqual([r.lo, r.hi], [T + 10_000, null]);
  });
});

describe('monotónico y reinicios', () => {
  test('las cotas avanzan con el monotónico descontando la deriva', () => {
    const c = synced();
    const elapsed = 3_600_000;
    const r = readClock(advanceClock(c, env(1_100 + elapsed, T + 50 + elapsed), P), env(1_100 + elapsed, T + 50 + elapsed), P);
    assert.equal(r.lo, T + elapsed - 720);
    assert.equal(r.hi, T + 100 + elapsed + 720);
  });

  test('salto del reloj del sistema dentro del mismo arranque', () => {
    const c = synced();
    const small = advanceClock(c, env(2_100, T + 1_050 + 4_000), P);
    assert.equal(small.wallStatus, 'verified');
    const big = advanceClock(c, env(2_100, T + 1_050 + 6_000), P);
    assert.equal(big.wallStatus, 'tampered');
  });

  test('tras reiniciar, la cota inferior sigue desde la última vista y la superior se pierde', () => {
    let c = synced();
    c = advanceClock(c, env(3_601_100, T + 3_600_050), P); // 1 h después
    const floor = c.lastSeen?.lo as number;
    assert.equal(floor, T + 3_600_000 - 720);
    c = advanceClock(c, env(5_000, T + 3_600_050 + 60_000 + 5_000, 'b2'), P); // 1 min apagado, 5 s de arranque
    const r = readClock(c, env(5_000, T + 3_665_050, 'b2'), P);
    assert.equal(r.lo, floor + 5_000 - 1);
    assert.equal(r.hi, null);
    assert.equal(r.quality, 'wall-corroborated');
    assert.equal(r.now, T + 3_665_050);
  });

  test('monotónico que retrocede en el mismo arranque se trata como reinicio', () => {
    const c = advanceClock(synced(), env(500, T + 50), P);
    assert.equal(c.hi, null);
    assert.equal(c.lo?.source, 'carried');
  });

  test('reloj atrasado al arrancar → manipulado', () => {
    let c = advanceClock(synced(), env(10_000, T + 8_950), P);
    c = advanceClock(c, env(5_000, T - 3_600_000, 'b2'), P);
    assert.equal(c.wallStatus, 'tampered');
  });

  test('con trustWallAfterReboot=false nunca se usa el reloj tras reiniciar', () => {
    const strict = resolvePolicy({ trustWallAfterReboot: false });
    let c = synced();
    c = advanceClock(c, env(5_000, T + 70_000, 'b2'), strict);
    const r = readClock(c, env(5_000, T + 70_000, 'b2'), strict);
    assert.equal(r.wallTrusted, false);
    assert.equal(r.quality, 'degraded');
  });

  test('riesgo residual documentado: pasos chicos + reinicios ganan como mucho wallJumpToleranceMs por reinicio', () => {
    // El alumno adelanta 4 s (bajo la tolerancia de 5 s), reinicia 20 s, y repite 10 veces sin red.
    let c = synced(0);
    let trueTime = T + 100;
    let mono = 1_100;
    let wallOffset = 0;
    let boot = 1;
    for (let i = 0; i < 10; i++) {
      wallOffset += 4_000;
      c = advanceClock(c, env(mono, trueTime + wallOffset, `b${boot}`), P);
      assert.equal(c.wallStatus, 'verified');
      trueTime += 25_000;
      mono = 5_000;
      boot += 1;
      c = advanceClock(c, env(mono, trueTime + wallOffset, `b${boot}`), P);
    }
    const r = readClock(c, env(mono, trueTime + wallOffset, `b${boot}`), P);
    const gained = (r.now as number) - trueTime;
    assert.ok(gained <= 10 * P.wallJumpToleranceMs, `ganó ${gained} ms`);
    assert.equal(gained, 40_000);
  });
});
