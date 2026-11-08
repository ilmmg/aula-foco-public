// Utilidades de prueba: claves de prueba, simulador de dispositivo y grabador de escenarios.
// Las claves privadas existen solo en memoria durante las pruebas; los vectores guardan solo claves públicas.

import assert from 'node:assert/strict';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { b64uEncode } from '../src/base64url.ts';
import { canonicalize, type Json } from '../src/canonical-json.ts';
import { beginTimeSync, createDeviceState, decide, ingest, observe, plan } from '../src/engine.ts';
import { jwkThumbprint } from '../src/jwk.ts';
import { signJws } from '../src/jws.ts';
import type {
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
export function rawJws(header: string, payload: string, signature: Uint8Array = new Uint8Array(64)): string {
  const enc = (s: string) => b64uEncode(new TextEncoder().encode(s));
  return `${enc(header)}.${enc(payload)}.${b64uEncode(signature)}`;
}

// ---------- tiempo ----------

/** Hora de Argentina (UTC−3, sin horario de verano) → ms epoch. Mes 1–12. */
export function art(y: number, mo: number, d: number, h: number, mi = 0, s = 0, ms = 0): number {
  return Date.UTC(y, mo - 1, d, h + 3, mi, s, ms);
}

/** Lunes 9 de noviembre de 2026, hora de Argentina. */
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
    } = {},
  ): string {
    const teachers = o.teachers ?? [{ tid: IDS.teacherId, key: this.teacher }];
    return signAs(o.signer ?? this.school, 'af-classroom+jws', {
      v: 1,
      schoolId: IDS.schoolId,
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

  revoke(key: TestKey, o: { gid?: string; seq?: number; iat?: number } = {}): string {
    return signAs(key, 'af-revoke+jws', {
      v: 1,
      gid: o.gid ?? IDS.guardianA,
      schoolId: IDS.schoolId,
      studentId: IDS.studentId,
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
  }): string {
    const payload: { [k: string]: Json } = {
      v: 1,
      cmdId: `cmd-${o.sessionId}-lock-${o.iat}`,
      schoolId: IDS.schoolId,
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

export interface DecisionExpect {
  readonly locked?: boolean;
  readonly reason?: string;
  readonly lockedUntil?: number | null;
  readonly nextChangeAt?: number | null;
  readonly quality?: string;
  readonly wallTrusted?: boolean;
  readonly wallTampered?: boolean;
}

export type VectorStep =
  | { readonly op: 'observe'; readonly env: Env }
  | { readonly op: 'beginTimeSync'; readonly env: Env; readonly nonce: string }
  | { readonly op: 'ingest'; readonly env: Env; readonly token: string; readonly expect: IngestExpect }
  | { readonly op: 'decide'; readonly env: Env; readonly expect: DecisionExpect }
  | { readonly op: 'plan'; readonly env: Env; readonly horizonMs: number; readonly expect: readonly PlannedLock[] };

export interface Vector {
  readonly name: string;
  readonly description: string;
  readonly enrollment: Enrollment;
  readonly policy: Partial<Policy>;
  readonly steps: readonly VectorStep[];
}

export function flattenDecision(d: Decision): Required<DecisionExpect> {
  return {
    locked: d.locked,
    reason: d.reason,
    lockedUntil: d.lockedUntil,
    nextChangeAt: d.nextChangeAt,
    quality: d.clock.quality,
    wallTrusted: d.clock.wallTrusted,
    wallTampered: d.clock.wallTampered,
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

let nonceCounter = 0;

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

  observe(): this {
    const env = this.dev.env();
    this.state = observe(this.state, env);
    this.steps.push({ op: 'observe', env });
    return this;
  }

  ingest(token: string, expect: IngestExpect): this {
    const env = this.dev.env();
    const out = ingest(this.state, env, token);
    this.state = out.state;
    assert.deepEqual(ingestSummary(out.result), expect, `${this.where()} ${JSON.stringify(out.result)}`);
    this.steps.push({ op: 'ingest', env, token, expect });
    return this;
  }

  /** Sincronización precisa: solicitud con nonce, el servidor firma a mitad de camino, respuesta tras `rttMs`. */
  sync(rttMs = 100): this {
    nonceCounter += 1;
    const nonce = `sync-nonce-${String(nonceCounter).padStart(6, '0')}`;
    const env = this.dev.env();
    this.state = beginTimeSync(this.state, env, nonce);
    this.steps.push({ op: 'beginTimeSync', env, nonce });
    const half = Math.floor(rttMs / 2);
    this.dev.advance(half);
    const token = this.world.timeAttestation(this.dev.trueTime, nonce);
    this.dev.advance(rttMs - half);
    return this.ingest(token, { ok: true, effect: 'time-anchored' });
  }

  decide(expect: DecisionExpect): this {
    const env = this.dev.env();
    const actual = flattenDecision(decide(this.state, env));
    assert.deepEqual(pick(actual, expect), expect, `${this.where()} ${JSON.stringify(actual)}`);
    this.steps.push({ op: 'decide', env, expect });
    return this;
  }

  plan(horizonMs: number, expect: readonly PlannedLock[]): this {
    const env = this.dev.env();
    const actual = plan(this.state, env, horizonMs);
    assert.deepEqual(actual, expect, this.where());
    this.steps.push({ op: 'plan', env, horizonMs, expect });
    return this;
  }

  /** Atajo para avanzar la hora real del simulador dentro de una cadena. */
  at(t: number): this {
    this.dev.advanceTo(t);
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
        const got = ingestSummary(out.result);
        if (!sameJson(got, step.expect)) {
          failures.push(`${where}: esperado ${JSON.stringify(step.expect)}, obtenido ${JSON.stringify(got)}`);
        }
        break;
      }
      case 'decide': {
        const got = pick(flattenDecision(decide(state, step.env)), step.expect);
        if (!sameJson(got, step.expect)) {
          failures.push(`${where}: esperado ${JSON.stringify(step.expect)}, obtenido ${JSON.stringify(got)}`);
        }
        break;
      }
      case 'plan': {
        const got = plan(state, step.env, step.horizonMs);
        if (!sameJson(got, step.expect)) {
          failures.push(`${where}: esperado ${JSON.stringify(step.expect)}, obtenido ${JSON.stringify(got)}`);
        }
        break;
      }
    }
  });
  return failures;
}
