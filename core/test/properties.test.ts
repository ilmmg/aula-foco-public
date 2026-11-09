// Prueba de propiedades: cientos de mañanas con acciones adversarias al azar (reinicios con y sin
// primera lectura tardía, modo avión, cambios de hora observados o no, hora automática, lecturas
// viejas fuera de orden, bootId que cambia sin reinicio, sincronizaciones demoradas, horas sin nonce y
// respuestas pre-firmadas inyectadas) sobre una sesión de 8:30 a 13:00.
// Invariantes:
//   (R) El reloj nunca miente: lo ≤ hora real ≤ hi.
//   (A) Anti-evasión: entre las 8:30 y las 13:00 (menos 5 s) el teléfono encendido está bloqueado.
//   (B) Kill-switch: pasadas las 13:00 + tiempo perdido por apagados + deriva + latencia, está libre.
//   (C) lockedUntil existe si y solo si hay bloqueo, y nunca supera la ventana del tutor.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driftAllowance } from '../src/clock.ts';
import { beginTimeSync, createDeviceState, decide, ingest, observe } from '../src/engine.ts';
import { DEFAULT_POLICY } from '../src/policy.ts';
import type { DeviceState, Env, Policy } from '../src/types.ts';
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
const SEEDS = 500;

function mustIngest(state: DeviceState, env: Env, token: string): DeviceState {
  const out = ingest(state, env, token);
  assert.ok(out.result.ok, JSON.stringify(out.result));
  return out.state;
}

function runSeed(seed: number, policy: Policy, checkEarlyUnlock = true): number {
  const rnd = mulberry32(seed);
  const between = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const dev = new SimDevice(mon(7, 50));
  dev.mono = between(30 * SECOND, 48 * HOUR); // uptime inicial variable
  let state = createDeviceState(world.enrollment, policy);
  let online = true;
  let lastPreciseTrue = 0;
  let lostSincePrecise = 0; // tiempo apagado + uptime no acreditado tras reinicios
  let roundingSincePrecise = 0;
  let nonceN = 0;
  let previousEnv: Env | null = null;
  let earlyUnlocks = 0;
  const log: string[] = [];

  const nextNonce = () => `fuzz-${seed}-${String(++nonceN).padStart(5, '0')}-nonce`;

  const sync = () => {
    const nonce = nextNonce();
    state = beginTimeSync(state, dev.env(), nonce);
    dev.advance(40);
    const token = world.timeAttestation(dev.trueTime, nonce);
    dev.advance(40);
    state = mustIngest(state, dev.env(), token);
    lastPreciseTrue = dev.trueTime - 40;
    lostSincePrecise = 0;
    roundingSincePrecise = 0;
  };

  const reboot = (down: number, bootMs: number) => {
    const lastMono = dev.mono; // última lectura observada antes de apagar
    dev.reboot(down, bootMs);
    // Reinicio normal: se acreditan hasta maxBootCreditMs. Si el arranque nuevo ya lleva más uptime que
    // la última lectura, el núcleo no puede distinguirlo de un cambio de bootId sin reinicio ("ambiguo")
    // y acredita solo la diferencia: queda más atrasado (del lado seguro).
    const credit = bootMs >= lastMono ? bootMs - lastMono : Math.min(bootMs, policy.maxBootCreditMs);
    lostSincePrecise += down + bootMs - credit;
    roundingSincePrecise += 2;
    online = rnd() < 0.5;
  };

  state = observe(state, dev.env());
  state = mustIngest(state, dev.env(), world.guardianRoster());
  state = mustIngest(state, dev.env(), world.classroomRoster());
  state = mustIngest(state, dev.env(), world.grant(world.guardianA));
  sync();
  dev.advanceTo(mon(8, 30));
  sync();
  state = mustIngest(state, dev.env(), world.lock({ sessionId: `s-${seed}`, iat: mon(8, 30), exp: mon(13, 30) }));

  while (dev.trueTime < mon(14)) {
    const action = between(0, 15);
    let skipObserve = false;
    switch (action) {
      case 0:
      case 1:
      case 2:
        dev.advance(between(SECOND, 25 * MINUTE));
        log.push(`avanza → ${new Date(dev.trueTime).toISOString()}`);
        break;
      case 3: {
        const down = between(0, 20 * MINUTE);
        const bootMs = rnd() < 0.8 ? between(2 * SECOND, MINUTE) : between(MINUTE, 40 * MINUTE);
        reboot(down, bootMs);
        log.push(`reinicia apagado=${down} arranque=${bootMs} red=${online}`);
        break;
      }
      case 4: {
        const sign = rnd() < 0.5 ? -1 : 1;
        dev.setWall(dev.trueTime + sign * between(5 * MINUTE, 5 * HOUR));
        log.push(`reloj desfasado ${dev.wallOffset} ms`);
        break;
      }
      case 5: {
        // Cambio de hora que la app no llega a ver: el alumno reinicia enseguida.
        dev.setWall(dev.trueTime + between(5 * MINUTE, 5 * HOUR));
        reboot(between(0, 5 * MINUTE), between(2 * SECOND, 30 * SECOND));
        log.push(`reloj +${dev.wallOffset} sin observar y reinicia`);
        break;
      }
      case 6:
        dev.setWall(dev.trueTime);
        log.push('reloj corregido');
        break;
      case 7:
        dev.autoTime = [true, false, null][between(0, 2)] as boolean | null;
        log.push(`hora automática ${dev.autoTime}`);
        break;
      case 8:
        online = !online;
        log.push(`red=${online}`);
        break;
      case 9:
        // Lectura vieja aplicada fuera de orden (mismo arranque, hasta 60 s atrás).
        if (previousEnv !== null && previousEnv.bootId === dev.env().bootId && dev.mono - previousEnv.monoMs <= 60 * SECOND) {
          state = observe(state, previousEnv);
          log.push('lectura vieja aplicada');
        }
        break;
      case 10:
        // El identificador de arranque cambia sin reinicio (p. ej. ajuste de reloj en iOS).
        dev.boot += 1;
        log.push('bootId cambia sin reiniciar');
        break;
      case 11:
        if (online) {
          // Sincronización demorada por el alumno: más de maxSyncRttMs → solo cota inferior.
          const nonce = nextNonce();
          state = beginTimeSync(state, dev.env(), nonce);
          dev.advance(between(1, 6 * SECOND));
          const token = world.timeAttestation(dev.trueTime, nonce);
          dev.advance(policy.maxSyncRttMs + between(1, 5 * SECOND));
          state = mustIngest(state, dev.env(), token);
          log.push('sincronización demorada');
        }
        break;
      case 12:
        if (online) {
          state = mustIngest(state, dev.env(), world.timeAttestation(dev.trueTime - between(0, 2 * SECOND)));
          log.push('hora sin nonce');
        }
        break;
      case 13: {
        // Respuesta con una hora vieja inyectada. Con nonces aleatorios el atacante no conoce el nonce
        // pendiente; aun si lo conociera, una hora que contradice la cota inferior se ignora.
        const lo = decide(state, dev.env()).clock.lo;
        if (online && lo !== null) {
          const nonce = nextNonce();
          state = beginTimeSync(state, dev.env(), nonce);
          const stale = lo - between(MINUTE, 3 * HOUR);
          const withPendingNonce = rnd() < 0.5;
          const before = decide(state, dev.env()).clock;
          state = mustIngest(state, dev.env(), world.timeAttestation(stale, withPendingNonce ? nonce : `${nonce}-ajeno`));
          const after = decide(state, dev.env()).clock;
          assert.equal(after.lo, before.lo, `semilla ${seed}: una hora vieja movió lo`);
          if (withPendingNonce) assert.equal(after.hi, before.hi, `semilla ${seed}: una hora vieja movió hi`);
          log.push(`respuesta vieja inyectada (nonce pendiente: ${withPendingNonce})`);
        }
        break;
      }
      default:
        if (online) {
          sync();
          log.push('sincroniza');
        } else {
          skipObserve = true;
        }
    }

    const env = dev.env();
    if (!skipObserve) state = observe(state, env);
    previousEnv = env;
    const d = decide(state, env);
    const t = dev.trueTime;
    const context = () => `semilla ${seed} a las ${new Date(t).toISOString()}: ${JSON.stringify(d)}\n${log.slice(-12).join('\n')}`;

    if (d.clock.lo !== null) assert.ok(d.clock.lo <= t, `(R) lo adelantado ${d.clock.lo - t} ms — ${context()}`);
    if (d.clock.hi !== null) assert.ok(d.clock.hi >= t, `(R) hi atrasado ${t - d.clock.hi} ms — ${context()}`);

    if (t >= mon(8, 30, 1) && t < mon(13) - 5 * SECOND && !d.locked) {
      earlyUnlocks += 1;
      if (checkEarlyUnlock) assert.fail(`(A) desbloqueo anticipado — ${context()}`);
    }

    const slack =
      lostSincePrecise +
      driftAllowance(Math.max(0, t - lastPreciseTrue), policy.clockDriftPpm) +
      roundingSincePrecise +
      policy.maxSyncRttMs +
      SECOND;
    if (t >= mon(13) + slack) assert.ok(!d.locked, `(B) kill-switch tardío (margen ${slack} ms) — ${context()}`);

    assert.equal(d.locked, d.lockedUntil !== null, `(C) — ${context()}`);
    if (d.locked) assert.ok((d.lockedUntil as number) <= mon(13), `(C) — ${context()}`);
  }
  return earlyUnlocks;
}

test(`propiedades con la política por defecto en ${SEEDS} mañanas adversarias`, () => {
  for (let seed = 1; seed <= SEEDS; seed++) runSeed(seed, DEFAULT_POLICY);
});

test(`propiedades (R), (B) y (C) con trustWallAfterReboot=true en ${SEEDS} mañanas`, () => {
  // Con esta política el riesgo residual documentado (cambios de hora no observados antes de reiniciar)
  // permite desbloquear antes: (A) se mide pero no se exige; el reloj, el kill-switch y lockedUntil sí.
  const lenient: Policy = { ...DEFAULT_POLICY, trustWallAfterReboot: true };
  let early = 0;
  for (let seed = 1; seed <= SEEDS; seed++) early += runSeed(seed, lenient, false);
  assert.ok(early > 0, 'se esperaba ver el riesgo residual en alguna semilla');
});
