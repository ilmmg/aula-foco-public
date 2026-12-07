// Utilidades de prueba: claves de prueba, simulador de dispositivo y grabador de escenarios.
// Las claves privadas existen solo en memoria durante las pruebas; los vectores guardan solo claves públicas.

import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { b64uEncode } from '../src/base64url.ts';
import { canonicalize, type Json } from '../src/canonical-json.ts';
import { stateDigest, stateDigestHash } from '../src/digest.ts';
import { beginTimeSync, createDeviceState, decide, ingest, observe, plan } from '../src/engine.ts';
import { jwkThumbprint } from '../src/jwk.ts';
import { signJws } from '../src/jws.ts';
import type {
  ActiveLock,
  Decision,
  DeviceState,
  EcPublicJwk,
  Enrollment,
  Env,
  IngestResult,
  Interval,
  MessageType,
  PlannedLock,
  Policy,
} from '../src/types.ts';

export const SECOND = 1_000;
export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

// ---------- claves ----------

export interface TestKey {
  readonly priv: KeyObject;
  readonly jwk: EcPublicJwk;
  readonly kid: string;
}

export function newKey(): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const exported = publicKey.export({ format: 'jwk' });
  const jwk: EcPublicJwk = { kty: 'EC', crv: 'P-256', x: exported.x as string, y: exported.y as string };
  return { priv: privateKey, jwk, kid: jwkThumbprint(jwk) };
}

export function signAs(key: TestKey, typ: MessageType, payload: Json): string {
  return signJws(typ, key.kid, payload, key.priv);
}

/** Arma un JWS con cabecera y carga arbitrarias (para probar rechazos). */
/** Cabecera y firma de `a` con la carga de `b`: firma válida de otro mensaje del mismo firmante. */
export function splice(a: string, b: string): string {
  const [h, , s] = a.split('.') as [string, string, string];
  return `${h}.${b.split('.')[1]}.${s}`;
}

export function rawJws(header: string, payload: string, signature: Uint8Array = new Uint8Array(64)): string {
  const enc = (s: string) => b64uEncode(new TextEncoder().encode(s));
  return `${enc(header)}.${enc(payload)}.${b64uEncode(signature)}`;
}

// ---------- tiempo ----------

/** Hora local de referencia (UTC−3, sin horario de verano) → ms epoch. Mes 1–12. */
export function art(y: number, mo: number, d: number, h: number, mi = 0, s = 0, ms = 0): number {
  return Date.UTC(y, mo - 1, d, h + 3, mi, s, ms);
}

/** Lunes 9 de noviembre de 2026, hora local de referencia (UTC−3). */
export function mon(h: number, mi = 0, s = 0, ms = 0): number {
  return art(2026, 11, 9, h, mi, s, ms);
}

/** Ventanas lunes a viernes de 08:00 a 13:00 (semana del 9/11/2026). */
export function schoolWeek(fromHour = 8, toHour = 13): Interval[] {
  return [9, 10, 11, 12, 13].map((d) => [art(2026, 11, d, fromHour), art(2026, 11, d, toHour)] as const);
}

/** Dispositivo simulado: hora real, monotónico, arranques y reloj del sistema manipulable. */
export class SimDevice {
  trueTime: number;
  mono = 30 * SECOND;
  boot = 1;
  wallOffset = 0;
  autoTime: boolean | null = true;

  constructor(trueTime: number) {
    this.trueTime = trueTime;
  }

  env(): Env {
    return { monoMs: this.mono, bootId: `boot-${this.boot}`, wallMs: this.trueTime + this.wallOffset, autoTime: this.autoTime };
  }

  advance(ms: number): void {
    assert.ok(ms >= 0);
    this.trueTime += ms;
    this.mono += ms;
  }

  advanceTo(t: number): void {
    assert.ok(t >= this.trueTime, `no se puede retroceder la hora real (${t} < ${this.trueTime})`);
    this.advance(t - this.trueTime);
  }

  /** Apaga `downMs` y arranca: el monotónico vuelve a contar desde cero. El reloj del sistema sigue su curso. */
  reboot(downMs: number, bootMs = 5 * SECOND): void {
    this.trueTime += downMs + bootMs;
    this.mono = bootMs;
    this.boot += 1;
  }

  setWall(wallMs: number): void {
    this.wallOffset = wallMs - this.trueTime;
  }
}

// ---------- mundo de prueba ----------

export const IDS = Object.freeze({
  schoolId: 'esc-norte',
  studentId: 'alu-7f3a9c',
  deviceId: 'dev-91c2e0',
  classroomId: 'aula-3b',
  teacherId: 'doc-ana',
  teacher2Id: 'doc-beto',
  guardianA: 'tut-a',
  guardianB: 'tut-b',
});

export interface GuardianSpec {
  readonly gid: string;
  readonly key: TestKey;
  readonly status?: 'active' | 'suspended';
}

export interface TeacherSpec {
  readonly tid: string;
  readonly key: TestKey;
}

export class World {
  readonly school = newKey();
  readonly time = newKey();
  readonly guardianA = newKey();
  readonly guardianB = newKey();
  readonly teacher = newKey();
  readonly teacher2 = newKey();
  readonly outsider = newKey();

  get enrollment(): Enrollment {
    return {
      deviceId: IDS.deviceId,
      studentId: IDS.studentId,
      schoolId: IDS.schoolId,
      schoolKey: this.school.jwk,
      timeKey: this.time.jwk,
    };
  }

  guardianRoster(
    o: {
      version?: number;
      grantPolicy?: 'any' | 'all';
      guardians?: readonly GuardianSpec[];
      studentId?: string;
      schoolId?: string;
      signer?: TestKey;
      iat?: number;
    } = {},
  ): string {
    const guardians = o.guardians ?? [{ gid: IDS.guardianA, key: this.guardianA }];
    return signAs(o.signer ?? this.school, 'af-guardians+jws', {
      v: 1,
      schoolId: o.schoolId ?? IDS.schoolId,
      studentId: o.studentId ?? IDS.studentId,
      version: o.version ?? 1,
      iat: o.iat ?? mon(7),
      grantPolicy: o.grantPolicy ?? 'any',
      guardians: guardians.map((g) => ({ gid: g.gid, jwk: { ...g.key.jwk }, status: g.status ?? 'active' })),
    });
  }

  classroomRoster(
    o: {
      classroomId?: string;
      version?: number;
      teachers?: readonly TeacherSpec[];
      students?: readonly string[];
      signer?: TestKey;
      iat?: number;
      schoolId?: string;
    } = {},
  ): string {
    const teachers = o.teachers ?? [{ tid: IDS.teacherId, key: this.teacher }];
    return signAs(o.signer ?? this.school, 'af-classroom+jws', {
      v: 1,
      schoolId: o.schoolId ?? IDS.schoolId,
      classroomId: o.classroomId ?? IDS.classroomId,
      version: o.version ?? 1,
      iat: o.iat ?? mon(7),
      teachers: teachers.map((t) => ({ tid: t.tid, jwk: { ...t.key.jwk } })),
      students: [...(o.students ?? [IDS.studentId, 'alu-otro01'])],
    });
  }

  grant(
    key: TestKey,
    o: {
      gid?: string;
      seq?: number;
      iat?: number;
      validFrom?: number;
      validUntil?: number;
      windows?: readonly Interval[];
      classroomIds?: readonly string[];
      studentId?: string;
    } = {},
  ): string {
    const payload: { [k: string]: Json } = {
      v: 1,
      gid: o.gid ?? IDS.guardianA,
      schoolId: IDS.schoolId,
      studentId: o.studentId ?? IDS.studentId,
      seq: o.seq ?? 1,
      iat: o.iat ?? mon(7),
      validFrom: o.validFrom ?? art(2026, 11, 9, 0),
      validUntil: o.validUntil ?? art(2026, 11, 14, 0),
      windows: (o.windows ?? schoolWeek()).map(([s, e]) => [s, e]),
    };
    if (o.classroomIds !== undefined) payload.classroomIds = [...o.classroomIds];
    return signAs(key, 'af-grant+jws', payload);
  }

  revoke(key: TestKey, o: { gid?: string; seq?: number; iat?: number; studentId?: string } = {}): string {
    return signAs(key, 'af-revoke+jws', {
      v: 1,
      gid: o.gid ?? IDS.guardianA,
      schoolId: IDS.schoolId,
      studentId: o.studentId ?? IDS.studentId,
      seq: o.seq ?? 1,
      iat: o.iat ?? mon(7),
    });
  }

  lock(o: {
    sessionId: string;
    iat: number;
    exp: number;
    nbf?: number;
    key?: TestKey;
    tid?: string;
    classroomId?: string;
    schoolId?: string;
  }): string {
    const payload: { [k: string]: Json } = {
      v: 1,
      cmdId: `cmd-${o.sessionId}-lock-${o.iat}`,
      schoolId: o.schoolId ?? IDS.schoolId,
      classroomId: o.classroomId ?? IDS.classroomId,
      tid: o.tid ?? IDS.teacherId,
      action: 'lock',
      sessionId: o.sessionId,
      iat: o.iat,
      exp: o.exp,
    };
    if (o.nbf !== undefined) payload.nbf = o.nbf;
    return signAs(o.key ?? this.teacher, 'af-cmd+jws', payload);
  }

  unlock(o: { sessionId: string; iat: number; key?: TestKey; tid?: string; classroomId?: string }): string {
    return signAs(o.key ?? this.teacher, 'af-cmd+jws', {
      v: 1,
      cmdId: `cmd-${o.sessionId}-unlock-${o.iat}`,
      schoolId: IDS.schoolId,
      classroomId: o.classroomId ?? IDS.classroomId,
      tid: o.tid ?? IDS.teacherId,
      action: 'unlock',
      sessionId: o.sessionId,
      iat: o.iat,
    });
  }

  timeAttestation(t: number, nonce?: string, signer: TestKey = this.time): string {
    return signAs(signer, 'af-time+jws', nonce === undefined ? { v: 1, t } : { v: 1, t, nonce });
  }
}

// ---------- escenarios grabables (vectores de conformidad) ----------

export type IngestExpect = { readonly ok: true; readonly effect: string } | { readonly ok: false; readonly error: string };

/** Subconjunto de la decisión que un escenario afirma a mano (oráculo independiente). */
export interface DecisionExpect {
  readonly locked?: boolean;
  readonly reason?: string;
  readonly lockedUntil?: number | null;
  readonly nextChangeAt?: number | null;
  readonly quality?: string;
  readonly wallTrusted?: boolean;
  readonly wallTampered?: boolean;
  readonly now?: number | null;
  readonly lo?: number | null;
  readonly hi?: number | null;
  readonly locks?: readonly ActiveLock[];
}

/** Decisión completa, tal como la guardan los vectores (los puertos deben coincidir en todo). */
export interface FullDecision {
  readonly locked: boolean;
  readonly reason: string;
  readonly lockedUntil: number | null;
  readonly nextChangeAt: number | null;
  readonly locks: readonly ActiveLock[];
  readonly clock: {
    readonly now: number | null;
    readonly lo: number | null;
    readonly hi: number | null;
    readonly quality: string;
    readonly wallTrusted: boolean;
    readonly wallTampered: boolean;
  };
}

export type VectorStep =
  | { readonly op: 'observe'; readonly env: Env; readonly digest: string }
  | { readonly op: 'beginTimeSync'; readonly env: Env; readonly nonce: string; readonly digest: string }
  | { readonly op: 'ingest'; readonly env: Env; readonly token: string; readonly expect: IngestExpect; readonly digest: string }
  | { readonly op: 'decide'; readonly env: Env; readonly expect: FullDecision; readonly digest: string }
  | {
      readonly op: 'plan';
      readonly env: Env;
      readonly horizonMs: number;
      readonly expect: readonly PlannedLock[];
      readonly digest: string;
    };

export interface Vector {
  readonly name: string;
  readonly description: string;
  readonly enrollment: Enrollment;
  readonly policy: Partial<Policy>;
  readonly steps: readonly VectorStep[];
}

export function fullDecision(d: Decision): FullDecision {
  return {
    locked: d.locked,
    reason: d.reason,
    lockedUntil: d.lockedUntil,
    nextChangeAt: d.nextChangeAt,
    locks: d.locks.map((l) => ({ classroomId: l.classroomId, sessionId: l.sessionId, until: l.until })),
    clock: {
      now: d.clock.now,
      lo: d.clock.lo,
      hi: d.clock.hi,
      quality: d.clock.quality,
      wallTrusted: d.clock.wallTrusted,
      wallTampered: d.clock.wallTampered,
    },
  };
}

function flatten(d: FullDecision): Required<DecisionExpect> {
  return {
    locked: d.locked,
    reason: d.reason,
    lockedUntil: d.lockedUntil,
    nextChangeAt: d.nextChangeAt,
    quality: d.clock.quality,
    wallTrusted: d.clock.wallTrusted,
    wallTampered: d.clock.wallTampered,
    now: d.clock.now,
    lo: d.clock.lo,
    hi: d.clock.hi,
    locks: d.locks,
  };
}

export function ingestSummary(r: IngestResult): IngestExpect {
  return r.ok ? { ok: true, effect: r.effect } : { ok: false, error: r.error };
}

function pick(full: Required<DecisionExpect>, expect: DecisionExpect): DecisionExpect {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(expect)) out[key] = full[key as keyof DecisionExpect];
  return out as DecisionExpect;
}

/** Nonce de un solo uso, 128 bits de un generador criptográfico (lo que exige el protocolo). */
export function freshNonce(): string {
  return randomBytes(16).toString('base64url');
}

export class Scenario {
  readonly name: string;
  readonly description: string;
  readonly world: World;
  readonly dev: SimDevice;
  readonly policy: Partial<Policy>;
  readonly steps: VectorStep[] = [];
  state: DeviceState;

  constructor(name: string, description: string, o: { start?: number; policy?: Partial<Policy>; world?: World } = {}) {
    this.name = name;
    this.description = description;
    this.world = o.world ?? new World();
    this.dev = new SimDevice(o.start ?? mon(7, 50));
    this.policy = o.policy ?? {};
    this.state = createDeviceState(this.world.enrollment, this.policy);
  }

  private where(): string {
    return `[${this.name}] paso ${this.steps.length + 1}`;
  }

  private digest(): string {
    return stateDigestHash(this.state);
  }

  /** Registra el paso del tiempo. `env` permite simular lecturas viejas o identificadores de arranque raros. */
  observe(env: Env = this.dev.env()): this {
    this.state = observe(this.state, env);
    this.steps.push({ op: 'observe', env, digest: this.digest() });
    return this;
  }

  ingest(token: string, expect: IngestExpect, env: Env = this.dev.env()): this {
    const out = ingest(this.state, env, token);
    this.state = out.state;
    assert.deepEqual(ingestSummary(out.result), expect, `${this.where()} ${JSON.stringify(out.result)}`);
    this.steps.push({ op: 'ingest', env, token, expect, digest: this.digest() });
    return this;
  }

  /** Inicia una sincronización y devuelve el nonce. */
  beginSync(nonce: string = freshNonce()): string {
    const env = this.dev.env();
    this.state = beginTimeSync(this.state, env, nonce);
    this.steps.push({ op: 'beginTimeSync', env, nonce, digest: this.digest() });
    return nonce;
  }

  /** Sincronización precisa: solicitud con nonce, el servidor firma a mitad de camino, respuesta tras `rttMs`. */
  sync(rttMs = 100): this {
    const nonce = this.beginSync();
    const half = Math.floor(rttMs / 2);
    this.dev.advance(half);
    const token = this.world.timeAttestation(this.dev.trueTime, nonce);
    this.dev.advance(rttMs - half);
    return this.ingest(token, { ok: true, effect: 'time-anchored' });
  }

  decide(expect: DecisionExpect, env: Env = this.dev.env()): this {
    const actual = fullDecision(decide(this.state, env));
    assert.deepEqual(pick(flatten(actual), expect), expect, `${this.where()} ${JSON.stringify(actual)}`);
    this.steps.push({ op: 'decide', env, expect: actual, digest: this.digest() });
    return this;
  }

  plan(horizonMs: number, expect: readonly PlannedLock[]): this {
    const env = this.dev.env();
    const actual = plan(this.state, env, horizonMs);
    assert.deepEqual(actual, expect, this.where());
    this.steps.push({ op: 'plan', env, horizonMs, expect: actual, digest: this.digest() });
    return this;
  }

  /** Avanza la hora real del simulador dentro de una cadena. */
  at(t: number): this {
    this.dev.advanceTo(t);
    return this;
  }

  /** Ejecuta código arbitrario sobre el simulador sin cortar la cadena. */
  tap(fn: (sc: this) => void): this {
    fn(this);
    return this;
  }

  toVector(): Vector {
    return { name: this.name, description: this.description, enrollment: this.world.enrollment, policy: this.policy, steps: this.steps };
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return canonicalize(a as Json) === canonicalize(b as Json);
}

/** Reproduce un vector con la implementación de referencia y devuelve los fallos encontrados. */
export function replayVector(vector: Vector): string[] {
  const failures: string[] = [];
  let state = createDeviceState(vector.enrollment, vector.policy);
  vector.steps.forEach((step, i) => {
    const where = `${vector.name} paso ${i + 1} (${step.op})`;
    let got: unknown = undefined;
    let expected: unknown = undefined;
    switch (step.op) {
      case 'observe':
        state = observe(state, step.env);
        break;
      case 'beginTimeSync':
        state = beginTimeSync(state, step.env, step.nonce);
        break;
      case 'ingest': {
        const out = ingest(state, step.env, step.token);
        state = out.state;
        got = ingestSummary(out.result);
        expected = step.expect;
        break;
      }
      case 'decide':
        got = fullDecision(decide(state, step.env));
        expected = step.expect;
        break;
      case 'plan':
        got = plan(state, step.env, step.horizonMs);
        expected = step.expect;
        break;
    }
    if (expected !== undefined && !sameJson(got, expected)) {
      failures.push(`${where}: esperado ${JSON.stringify(expected)}, obtenido ${JSON.stringify(got)}`);
    }
    const digest = stateDigestHash(state);
    if (digest !== step.digest) {
      failures.push(`${where}: el resumen del estado difiere (${digest} ≠ ${step.digest}): ${canonicalize(stateDigest(state))}`);
    }
  });
  return failures;
}
