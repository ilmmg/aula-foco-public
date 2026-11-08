// Prueba de propiedades: cientos de secuencias adversarias al azar (reinicios, modo avión, cambios de
// hora grandes, hora automática encendida/apagada, sincronizaciones) sobre una mañana de clase.
// Invariantes:
//   (A) Anti-evasión: entre las 8:30 y las 13:00 (menos 5 s de margen) el dispositivo encendido está bloqueado.
//   (B) Kill-switch: pasadas las 13:00 + tiempo apagado desde la última sincronización + deriva, está desbloqueado.
//   (C) Nunca informa un fin de bloqueo posterior a la ventana firmada por el tutor.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driftAllowance } from '../src/clock.ts';
import { beginTimeSync, createDeviceState, decide, ingest, observe } from '../src/engine.ts';
import { DEFAULT_POLICY } from '../src/policy.ts';
import type { DeviceState } from '../src/types.ts';
import { HOUR, MINUTE, SECOND, SimDevice, World, mon } from './helpers.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const world = new World();
const SEEDS = 400;

function mustIngest(state: DeviceState, dev: SimDevice, token: string): DeviceState {
  const out = ingest(state, dev.env(), token);
  assert.ok(out.result.ok, JSON.stringify(out.result));
  return out.state;
}

function runSeed(seed: number): void {
  const rnd = mulberry32(seed);
  const between = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const dev = new SimDevice(mon(7, 50));
  let state = createDeviceState(world.enrollment);
  let online = true;
  let lastSyncTrue = 0;
  let downSinceSync = 0;
  let rebootsSinceSync = 0;
  let nonceN = 0;
  const log: string[] = [];

  const sync = () => {
    nonceN += 1;
    const nonce = `fuzz-${seed}-nonce-${String(nonceN).padStart(5, '0')}`;
    state = beginTimeSync(state, dev.env(), nonce);
    dev.advance(40);
    const token = world.timeAttestation(dev.trueTime, nonce);
    dev.advance(40);
    state = mustIngest(state, dev, token);
    lastSyncTrue = dev.trueTime - 40;
    downSinceSync = 0;
    rebootsSinceSync = 0;
  };

  state = observe(state, dev.env());
  state = mustIngest(state, dev, world.guardianRoster());
  state = mustIngest(state, dev, world.classroomRoster());
  state = mustIngest(state, dev, world.grant(world.guardianA));
  sync();
  dev.advanceTo(mon(8, 30));
  sync();
  state = mustIngest(state, dev, world.lock({ sessionId: `s-${seed}`, iat: mon(8, 30), exp: mon(13, 30) }));

  while (dev.trueTime < mon(14)) {
    const action = between(0, 9);
    switch (action) {
      case 0:
      case 1:
      case 2:
        dev.advance(between(SECOND, 25 * MINUTE));
        log.push(`avanza → ${new Date(dev.trueTime).toISOString()}`);
        break;
      case 3: {
        const down = between(0, 20 * MINUTE);
        dev.reboot(down);
        downSinceSync += down;
        rebootsSinceSync += 1;
        online = rnd() < 0.5;
        log.push(`reinicia ${down} ms, red=${online}`);
        break;
      }
      case 4: {
        const sign = rnd() < 0.5 ? -1 : 1;
        dev.setWall(dev.trueTime + sign * between(5 * MINUTE, 5 * HOUR));
        log.push(`reloj desfasado ${dev.wallOffset} ms`);
        break;
      }
      case 5:
        dev.setWall(dev.trueTime);
        log.push('reloj corregido');
        break;
      case 6:
        dev.autoTime = [true, false, null][between(0, 2)] as boolean | null;
        log.push(`hora automática ${dev.autoTime}`);
        break;
      case 7:
        online = !online;
        log.push(`red=${online}`);
        break;
      default:
        if (online) {
          sync();
          log.push('sincroniza');
        }
    }

    state = observe(state, dev.env());
    const d = decide(state, dev.env());
    const t = dev.trueTime;
    const context = () => `semilla ${seed} a las ${new Date(t).toISOString()}: ${JSON.stringify(d)}\n${log.slice(-12).join('\n')}`;

    if (t >= mon(8, 30, 1) && t < mon(13) - 5 * SECOND) assert.ok(d.locked, `(A) desbloqueo anticipado — ${context()}`);

    const slack = downSinceSync + driftAllowance(t - lastSyncTrue, DEFAULT_POLICY.clockDriftPpm) + 2 * rebootsSinceSync + 200;
    if (t >= mon(13) + slack) assert.ok(!d.locked, `(B) kill-switch tardío — ${context()}`);

    if (d.locked) assert.ok((d.lockedUntil as number) <= mon(13), `(C) — ${context()}`);
  }
}

test(`propiedades del kill-switch y anti-evasión en ${SEEDS} mañanas adversarias`, () => {
  for (let seed = 1; seed <= SEEDS; seed++) runSeed(seed);
});
