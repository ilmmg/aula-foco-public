// Escenarios de punta a punta. Cada uno se ejecuta como prueba y además se graba como vector de
// conformidad (vectors/conformance.json) que las implementaciones Swift y Kotlin deben reproducir.
// Los valores esperados están escritos a mano; donde interviene la deriva del reloj se indica el cálculo.

import { canonicalize } from '../src/canonical-json.ts';
import {
  DAY,
  HOUR,
  IDS,
  MINUTE,
  Scenario,
  art,
  mon,
  newKey,
  rawJws,
  schoolWeek,
  type GuardianSpec,
  type IngestExpect,
} from './helpers.ts';

const OK = (effect: string): IngestExpect => ({ ok: true, effect });
const ERR = (error: string): IngestExpect => ({ ok: false, error });

/** Padrones, autorización del tutor A (lun–vie 8–13 h) y sincronización precisa a las 7:50. */
function baseline(
  sc: Scenario,
  o: { guardians?: readonly GuardianSpec[]; grantPolicy?: 'any' | 'all'; grantA?: boolean } = {},
): Scenario {
  const w = sc.world;
  const rosterOptions = {
    ...(o.guardians === undefined ? {} : { guardians: o.guardians }),
    ...(o.grantPolicy === undefined ? {} : { grantPolicy: o.grantPolicy }),
  };
  sc.observe()
    .ingest(w.guardianRoster(rosterOptions), OK('roster-updated'))
    .ingest(w.classroomRoster(), OK('classroom-updated'));
  if (o.grantA !== false) sc.ingest(w.grant(w.guardianA), OK('statement-recorded'));
  return sc.sync();
}

/** El docente bloquea a las 8:30 hasta las 13:30 (el tutor solo autorizó hasta las 13:00). */
function lockAt830(sc: Scenario, sessionId = 's-0830'): Scenario {
  return sc
    .at(mon(8, 30))
    .sync()
    .ingest(sc.world.lock({ sessionId, iat: mon(8, 30), exp: mon(13, 30) }), OK('session-started'));
}

function bothGuardians(sc: Scenario): GuardianSpec[] {
  return [
    { gid: IDS.guardianA, key: sc.world.guardianA },
    { gid: IDS.guardianB, key: sc.world.guardianB },
  ];
}

export interface ScenarioDef {
  readonly name: string;
  readonly build: () => Scenario;
}

export const SCENARIOS: readonly ScenarioDef[] = [
  {
    name: 'qa01-bloqueo-con-dos-llaves',
    build: () => {
      const sc = new Scenario(
        'qa01-bloqueo-con-dos-llaves',
        'El tutor autoriza lun–vie 8–13 h y el docente bloquea a las 8:30: queda bloqueado hasta las 13:00, no hasta las 13:30 que pidió el docente.',
      );
      baseline(sc).decide({ locked: false, reason: 'NO_SESSION', quality: 'synced', wallTrusted: true });
      return lockAt830(sc).decide({
        locked: true,
        reason: 'LOCKED',
        lockedUntil: mon(13),
        nextChangeAt: mon(13),
        quality: 'synced',
        wallTrusted: true,
        wallTampered: false,
      });
    },
  },
  {
    name: 'qa02-modo-avion',
    build: () => {
      const sc = new Scenario('qa02-modo-avion', 'Sin red desde las 8:30: el bloqueo persiste igual durante toda la mañana.');
      lockAt830(baseline(sc));
      for (const h of [9, 10, 11, 12]) sc.at(mon(h)).observe().decide({ locked: true, lockedUntil: mon(13), quality: 'synced' });
      return sc;
    },
  },
  {
    name: 'qa03-desbloqueo-exacto-sin-red',
    build: () => {
      const sc = new Scenario(
        'qa03-desbloqueo-exacto-sin-red',
        'Sin red y con el reloj verificado, el desbloqueo ocurre exactamente a las 13:00:00.000.',
      );
      lockAt830(baseline(sc));
      return sc
        .at(mon(12, 59, 59, 999))
        .decide({ locked: true })
        .at(mon(13))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', lockedUntil: null, nextChangeAt: null });
    },
  },
  {
    name: 'qa03-desbloqueo-sin-hora-automatica',
    build: () => {
      // Sin hora automática se usa solo la cota inferior: ancla 08:30:00.050; a las 13:00:05 transcurrieron
      // 16 204 900 ms → deriva ceil(16 204 900·200/10⁶) = 3241 ms → lo = 13:00:01.709 ≥ 13:00.
      const sc = new Scenario(
        'qa03-desbloqueo-sin-hora-automatica',
        'Si el alumno apaga la hora automática se usa la cota inferior: desbloquea a las 13:00 con unos 3 s de margen por deriva.',
      );
      lockAt830(baseline(sc));
      sc.dev.autoTime = false;
      return sc
        .at(mon(9))
        .observe()
        .decide({ locked: true, wallTrusted: false, quality: 'synced' })
        .at(mon(13))
        .decide({ locked: true })
        .at(mon(13, 0, 5))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW' });
    },
  },
  {
    name: 'qa04-adelantar-el-reloj',
    build: () => {
      const sc = new Scenario(
        'qa04-adelantar-el-reloj',
        'El alumno pone 13:01 a las 9:00: se detecta, el bloqueo sigue y una sincronización no "lava" un reloj que sigue mal.',
      );
      lockAt830(baseline(sc)).at(mon(9));
      sc.dev.setWall(mon(13, 1));
      return sc
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), wallTampered: true, wallTrusted: false, quality: 'synced' })
        .at(mon(10))
        .sync()
        .decide({ locked: true, wallTampered: true })
        .at(mon(12, 59))
        .decide({ locked: true })
        .at(mon(13, 0, 5))
        .decide({ locked: false });
    },
  },
  {
    name: 'qa04-atrasar-el-reloj',
    build: () => {
      const sc = new Scenario(
        'qa04-atrasar-el-reloj',
        'Atrasar el reloj tampoco cambia nada: el desbloqueo sigue a las 13:00 reales.',
      );
      lockAt830(baseline(sc)).at(mon(9));
      sc.dev.setWall(mon(5));
      return sc
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), wallTampered: true })
        .at(mon(13, 0, 5))
        .decide({ locked: false });
    },
  },
  {
    name: 'qa05-reinicio-sin-red-reloj-intacto',
    build: () => {
      const sc = new Scenario(
        'qa05-reinicio-sin-red-reloj-intacto',
        'Reinicio en frío sin red a las 10:00 (2 min apagado): el bloqueo vuelve al arrancar y termina exactamente a las 13:00.',
      );
      lockAt830(baseline(sc)).at(mon(10)).observe();
      sc.dev.reboot(2 * MINUTE);
      return sc
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), quality: 'wall-corroborated', wallTrusted: true })
        .at(mon(12, 59, 59, 999))
        .decide({ locked: true })
        .at(mon(13))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW' });
    },
  },
  {
    name: 'qa05-reinicio-sin-red-reloj-manipulado',
    build: () => {
      // Piso al apagar (10:00): 08:30:00.050 + 5 399 900 − 1080 = 09:59:58.870. Arranca 10:10:05 con mono 5000.
      // 13:09:00 → mono 10 740 000, deriva 2148 → lo 12:58:56.722 (bloqueado).
      // 13:10:30 → mono 10 830 000, deriva 2166 → lo 13:00:26.704 (desbloqueado).
      const sc = new Scenario(
        'qa05-reinicio-sin-red-reloj-manipulado',
        'Pone 13:01 y reinicia sin red: no se confía en el reloj; el bloqueo dura como mucho el tiempo que estuvo apagado de más (10 min).',
      );
      lockAt830(baseline(sc)).at(mon(10));
      sc.dev.setWall(mon(13, 1));
      sc.observe();
      sc.dev.reboot(10 * MINUTE);
      return sc
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), quality: 'degraded', wallTrusted: false, wallTampered: true })
        .at(mon(13))
        .decide({ locked: true })
        .at(mon(13, 9))
        .decide({ locked: true })
        .at(mon(13, 10, 30))
        .decide({ locked: false });
    },
  },
  {
    name: 'qa05-reinicio-sin-confiar-en-el-reloj',
    build: () => {
      // Con trustWallAfterReboot=false: piso 09:59:58.870, arranca 10:02:05; a las 13:02:30 lo = 13:00:26.704.
      const sc = new Scenario(
        'qa05-reinicio-sin-confiar-en-el-reloj',
        'Política estricta: tras reiniciar sin red nunca se usa el reloj del sistema; el bloqueo se extiende lo que duró el apagado.',
        { policy: { trustWallAfterReboot: false } },
      );
      lockAt830(baseline(sc)).at(mon(10)).observe();
      sc.dev.reboot(2 * MINUTE);
      return sc
        .observe()
        .decide({ locked: true, quality: 'degraded', wallTrusted: false })
        .at(mon(13))
        .decide({ locked: true })
        .at(mon(13, 2, 30))
        .decide({ locked: false });
    },
  },
  {
    name: 'qa05-reloj-atrasado-al-arrancar',
    build: () => {
      const sc = new Scenario(
        'qa05-reloj-atrasado-al-arrancar',
        'Si al arrancar el reloj del sistema quedó antes que la última hora vista, se marca como manipulado.',
      );
      lockAt830(baseline(sc)).at(mon(10)).observe();
      sc.dev.reboot(MINUTE);
      sc.dev.setWall(mon(9));
      return sc.observe().decide({ locked: true, quality: 'degraded', wallTampered: true });
    },
  },
  {
    name: 'reloj-incorrecto-antes-de-sincronizar',
    build: () => {
      const sc = new Scenario(
        'reloj-incorrecto-antes-de-sincronizar',
        'Reloj adelantado 2 h desde antes de instalar: la primera sincronización lo detecta y tras un reinicio no se lo usa.',
      );
      sc.dev.setWall(mon(9, 50));
      baseline(sc).decide({ locked: false, reason: 'NO_SESSION', quality: 'synced', wallTrusted: false, wallTampered: true });
      lockAt830(sc).decide({ locked: true, wallTampered: true }).at(mon(10)).observe();
      sc.dev.reboot(10 * MINUTE);
      return sc.observe().decide({ locked: true, quality: 'degraded', wallTrusted: false }).at(mon(13)).decide({ locked: true });
    },
  },
  {
    name: 'oposicion-de-un-tutor',
    build: () => {
      const sc = new Scenario(
        'oposicion-de-un-tutor',
        'Padres separados (política "cualquiera"): si uno revoca, no hay bloqueo aunque el otro vuelva a autorizar; vuelve cuando quien se opuso autoriza.',
      );
      const w = sc.world;
      lockAt830(baseline(sc, { guardians: bothGuardians(sc) })).decide({ locked: true });
      return sc
        .at(mon(9))
        .ingest(w.revoke(w.guardianB, { gid: IDS.guardianB, seq: 1, iat: mon(9) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN', lockedUntil: null })
        .ingest(w.grant(w.guardianA, { seq: 2, iat: mon(9, 5) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianB, { gid: IDS.guardianB, seq: 2, iat: mon(9, 10) }), OK('statement-recorded'))
        .decide({ locked: true, lockedUntil: mon(13) });
    },
  },
  {
    name: 'politica-ambos-tutores',
    build: () => {
      const sc = new Scenario(
        'politica-ambos-tutores',
        'Con orden judicial que exige a ambos: hace falta la firma de los dos y rige la intersección de sus ventanas.',
      );
      const w = sc.world;
      lockAt830(baseline(sc, { guardians: bothGuardians(sc), grantPolicy: 'all' })).decide({
        locked: false,
        reason: 'NO_AUTHORIZATION',
      });
      return sc
        .ingest(w.grant(w.guardianB, { gid: IDS.guardianB, windows: schoolWeek(8, 12) }), OK('statement-recorded'))
        .decide({ locked: true, lockedUntil: mon(12) })
        .at(mon(12))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW' });
    },
  },
  {
    name: 'tutor-suspendido',
    build: () => {
      const sc = new Scenario(
        'tutor-suspendido',
        'Si la escuela registra que un progenitor tiene la responsabilidad parental suspendida, su revocación deja de contar.',
      );
      const w = sc.world;
      lockAt830(baseline(sc, { guardians: bothGuardians(sc) }));
      return sc
        .at(mon(9))
        .ingest(w.revoke(w.guardianB, { gid: IDS.guardianB, iat: mon(9) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(
          w.guardianRoster({
            version: 2,
            iat: mon(9, 5),
            guardians: [
              { gid: IDS.guardianA, key: w.guardianA },
              { gid: IDS.guardianB, key: w.guardianB, status: 'suspended' },
            ],
          }),
          OK('roster-updated'),
        )
        .decide({ locked: true });
    },
  },
  {
    name: 'firmas-de-otro-rol',
    build: () => {
      const sc = new Scenario(
        'firmas-de-otro-rol',
        'Cada mensaje solo vale con la clave de su rol: un docente no firma autorizaciones, un tutor no da órdenes, nadie se hace pasar por otro.',
      );
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      return sc
        .ingest(w.grant(w.teacher), ERR('UNKNOWN_SIGNER'))
        .ingest(w.lock({ sessionId: 's-x', iat: t, exp: t + HOUR, key: w.guardianA }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.timeAttestation(t, undefined, w.school), ERR('UNKNOWN_SIGNER'))
        .ingest(w.guardianRoster({ version: 2, signer: w.time }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.lock({ sessionId: 's-x', iat: t, exp: t + HOUR, key: w.outsider }), ERR('UNKNOWN_SIGNER'))
        .ingest(
          w.classroomRoster({
            version: 2,
            teachers: [
              { tid: IDS.teacherId, key: w.teacher },
              { tid: IDS.teacher2Id, key: w.teacher2 },
            ],
          }),
          OK('classroom-updated'),
        )
        .ingest(w.lock({ sessionId: 's-y', iat: t, exp: t + HOUR, tid: IDS.teacher2Id }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.grant(w.guardianA, { gid: IDS.guardianB }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.grant(w.guardianA, { studentId: 'alu-ajeno' }), ERR('WRONG_SCOPE'))
        .ingest(w.guardianRoster({ version: 3, studentId: 'alu-ajeno' }), ERR('WRONG_SCOPE'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  },
  {
    name: 'tokens-malformados',
    build: () => {
      const sc = new Scenario(
        'tokens-malformados',
        'Rechazo de alg "none"/HMAC, claves embebidas, tipos desconocidos, JSON no canónico, firmas cambiadas y basura.',
      );
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      const good = w.lock({ sessionId: 's-1', iat: t, exp: t + HOUR });
      const other = w.lock({ sessionId: 's-2', iat: t, exp: t + HOUR });
      const [h, , s] = good.split('.') as [string, string, string];
      const kid = w.teacher.kid;
      const header = (alg: string, typ = 'af-cmd+jws') => canonicalize({ alg, kid, typ });
      const withJwk = canonicalize({ alg: 'ES256', jwk: { ...w.outsider.jwk }, kid, typ: 'af-cmd+jws' });
      return sc
        .ingest(rawJws(header('none'), '{"v":1}'), ERR('UNSUPPORTED_ALG'))
        .ingest(rawJws(header('HS256'), '{"v":1}'), ERR('UNSUPPORTED_ALG'))
        .ingest(rawJws(withJwk, '{"v":1}'), ERR('MALFORMED'))
        .ingest(rawJws(header('ES256', 'af-otro+jws'), '{"v":1}'), ERR('UNKNOWN_TYPE'))
        .ingest(rawJws(header('ES256'), '{ "v": 1 }'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":1,"v":1}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":1.0}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(`{"kid":"${kid}","alg":"ES256","typ":"af-cmd+jws"}`, '{"v":1}'), ERR('NON_CANONICAL'))
        .ingest(`${h}.${other.split('.')[1]}.${s}`, ERR('BAD_SIGNATURE'))
        .ingest(`${good.split('.').slice(0, 2).join('.')}.AAAA`, ERR('MALFORMED'))
        .ingest(`${h}=.${good.split('.')[1]}.${s}`, ERR('MALFORMED'))
        .ingest('esto-no-es-un-jws', ERR('MALFORMED'))
        .ingest('x'.repeat(70_000), ERR('TOO_LARGE'))
        .decide({ locked: false, reason: 'NO_SESSION' })
        .ingest(good, OK('session-started'))
        .decide({ locked: true });
    },
  },
  {
    name: 'alumno-sale-del-aula',
    build: () => {
      const sc = new Scenario(
        'alumno-sale-del-aula',
        'Si la escuela saca al alumno del aula, su sesión termina y no acepta más órdenes de esa aula; no se puede volver a un padrón viejo.',
      );
      const w = sc.world;
      lockAt830(baseline(sc)).decide({ locked: true });
      return sc
        .ingest(w.classroomRoster({ version: 2, iat: mon(8, 35), students: ['alu-otro01'] }), OK('classroom-updated'))
        .decide({ locked: false, reason: 'NO_SESSION' })
        .ingest(w.lock({ sessionId: 's-2', iat: mon(8, 30), exp: mon(9, 30) }), ERR('NOT_ENROLLED_IN_CLASSROOM'))
        .ingest(w.classroomRoster({ version: 1 }), ERR('ROLLBACK'));
    },
  },
  {
    name: 'docente-dado-de-baja',
    build: () => {
      const sc = new Scenario(
        'docente-dado-de-baja',
        'Si el docente que bloqueó deja de figurar en el aula, su sesión termina.',
      );
      const w = sc.world;
      lockAt830(baseline(sc));
      return sc
        .ingest(w.classroomRoster({ version: 2, teachers: [{ tid: IDS.teacher2Id, key: w.teacher2 }] }), OK('classroom-updated'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  },
  {
    name: 'repeticion-de-ordenes',
    build: () => {
      const sc = new Scenario(
        'repeticion-de-ordenes',
        'Reenviar una orden vieja no sirve: un bloqueo ya terminado no vuelve y un desbloqueo viejo no termina otra sesión.',
      );
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const lock1 = w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 30) });
      const unlock1 = w.unlock({ sessionId: 's-1', iat: mon(8, 40) });
      const lock2 = w.lock({ sessionId: 's-2', iat: mon(8, 45), exp: mon(10) });
      return sc
        .ingest(lock1, OK('session-started'))
        .decide({ locked: true, lockedUntil: mon(9, 30) })
        .at(mon(8, 40))
        .ingest(unlock1, OK('session-ended'))
        .decide({ locked: false, reason: 'NO_SESSION' })
        .ingest(lock1, ERR('SESSION_ENDED'))
        .at(mon(8, 45))
        .ingest(lock2, OK('session-started'))
        .ingest(unlock1, OK('no-op'))
        .ingest(lock2, OK('no-op'))
        .decide({ locked: true, lockedUntil: mon(10) });
    },
  },
  {
    name: 'desbloqueo-antes-que-bloqueo',
    build: () => {
      const sc = new Scenario(
        'desbloqueo-antes-que-bloqueo',
        'Si la red entrega el desbloqueo antes que el bloqueo, el bloqueo que llega después no se aplica.',
      );
      const w = sc.world;
      baseline(sc).at(mon(8, 31)).sync();
      return sc
        .ingest(w.unlock({ sessionId: 's-1', iat: mon(8, 31) }), OK('no-op'))
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 30) }), ERR('SESSION_ENDED'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  },
  {
    name: 'bloqueo-fuera-del-horario-autorizado',
    build: () => {
      const sc = new Scenario(
        'bloqueo-fuera-del-horario-autorizado',
        'Una orden del docente a las 14:00 se registra pero no bloquea: está fuera de la ventana firmada por el tutor.',
      );
      const w = sc.world;
      baseline(sc).at(mon(14)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-tarde', iat: mon(14), exp: mon(15) }), OK('session-started'))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', nextChangeAt: null });
    },
  },
  {
    name: 'bloqueo-planificado',
    build: () => {
      const sc = new Scenario(
        'bloqueo-planificado',
        'El docente planifica de 8:00 a 9:20: queda pendiente, aparece en el plan (para armar el horario en iOS) y se aplica solo.',
      );
      const w = sc.world;
      baseline(sc).at(mon(7, 55));
      return sc
        .ingest(w.lock({ sessionId: 's-plan', iat: mon(7, 55), nbf: mon(8), exp: mon(9, 20) }), OK('session-started'))
        .decide({ locked: false, reason: 'SESSION_PENDING', nextChangeAt: mon(8) })
        .plan(DAY, [{ classroomId: IDS.classroomId, sessionId: 's-plan', start: mon(8), end: mon(9, 20) }])
        .at(mon(8))
        .decide({ locked: true, lockedUntil: mon(9, 20), nextChangeAt: mon(9, 20) })
        .at(mon(9, 20))
        .decide({ locked: false, reason: 'SESSION_EXPIRED' })
        .observe()
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  },
  {
    name: 'sin-hora-confiable',
    build: () => {
      const sc = new Scenario(
        'sin-hora-confiable',
        'Sin ninguna hora firmada no se acepta ningún bloqueo; con solo una cota inferior sí, pero sin confiar en el reloj del sistema.',
      );
      const w = sc.world;
      sc.observe()
        .ingest(w.guardianRoster(), OK('roster-updated'))
        .ingest(w.classroomRoster(), OK('classroom-updated'))
        .ingest(w.grant(w.guardianA), OK('statement-recorded'))
        .ingest(w.lock({ sessionId: 's-1', iat: mon(7, 50), exp: mon(9) }), ERR('NO_TRUSTED_TIME'))
        .decide({ locked: false, reason: 'NO_TRUSTED_TIME', quality: 'none' });
      return sc
        .ingest(w.timeAttestation(sc.dev.trueTime), OK('time-anchored'))
        .decide({ quality: 'lower-bound', wallTrusted: false })
        .ingest(w.lock({ sessionId: 's-1', iat: mon(7, 50), exp: mon(9) }), OK('session-started'))
        .at(mon(8, 30))
        .decide({ locked: true, quality: 'lower-bound', lockedUntil: mon(9) });
    },
  },
  {
    name: 'rollback-de-padrones',
    build: () => {
      const sc = new Scenario('rollback-de-padrones', 'No se puede volver a una versión anterior de un padrón.');
      const w = sc.world;
      return sc
        .observe()
        .ingest(w.guardianRoster({ version: 2 }), OK('roster-updated'))
        .ingest(w.guardianRoster({ version: 1 }), ERR('ROLLBACK'))
        .ingest(w.guardianRoster({ version: 2 }), OK('no-op'))
        .ingest(w.classroomRoster({ version: 3 }), OK('classroom-updated'))
        .ingest(w.classroomRoster({ version: 2 }), ERR('ROLLBACK'));
    },
  },
  {
    name: 'limites-de-politica',
    build: () => {
      const sc = new Scenario(
        'limites-de-politica',
        'Topes de seguridad: vigencia de la autorización, largo de ventana, duración de sesión, anticipación, iat futuro y vencimiento.',
      );
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      return sc
        .ingest(w.grant(w.guardianA, { seq: 2, validUntil: art(2026, 11, 18, 0) }), ERR('POLICY_LIMIT'))
        .ingest(w.grant(w.guardianA, { seq: 2, windows: [[mon(7), mon(18)]] }), ERR('POLICY_LIMIT'))
        .ingest(w.lock({ sessionId: 's-largo', iat: t, exp: t + 7 * HOUR }), ERR('POLICY_LIMIT'))
        .ingest(
          w.lock({ sessionId: 's-lejos', iat: t, nbf: t + 8 * DAY, exp: t + 8 * DAY + HOUR }),
          ERR('POLICY_LIMIT'),
        )
        .ingest(w.lock({ sessionId: 's-futuro', iat: t + 10 * MINUTE, exp: t + HOUR }), ERR('POLICY_LIMIT'))
        .ingest(w.lock({ sessionId: 's-viejo', iat: mon(7), exp: mon(8) }), ERR('EXPIRED'))
        .ingest(w.lock({ sessionId: 's-vacio', iat: t, exp: t }), ERR('SCHEMA'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  },
  {
    name: 'atestaciones-de-hora-viejas-o-ajenas',
    build: () => {
      const sc = new Scenario(
        'atestaciones-de-hora-viejas-o-ajenas',
        'Repetir una hora firmada vieja no atrasa el reloj; una con nonce que nadie pidió solo cuenta como cota inferior.',
      );
      const w = sc.world;
      lockAt830(baseline(sc));
      return sc
        .ingest(w.timeAttestation(mon(7)), OK('time-anchored'))
        .decide({ locked: true, quality: 'synced', wallTrusted: true, lockedUntil: mon(13) })
        .ingest(w.timeAttestation(mon(8, 30), 'nonce-que-nadie-pidio-01'), OK('time-anchored'))
        .decide({ locked: true, quality: 'synced' });
    },
  },
  {
    name: 'rotacion-de-claves-de-tutores',
    build: () => {
      const sc = new Scenario(
        'rotacion-de-claves-de-tutores',
        'Si la escuela rota la clave de un tutor, su oposición sigue vigente; las autorizaciones firmadas con la clave vieja dejan de valer.',
      );
      const w = sc.world;
      const b2 = newKey();
      const a2 = newKey();
      lockAt830(baseline(sc, { guardians: bothGuardians(sc) })).decide({ locked: true });
      return sc
        .at(mon(9))
        .ingest(w.revoke(w.guardianB, { gid: IDS.guardianB, iat: mon(9) }), OK('statement-recorded'))
        .ingest(
          w.guardianRoster({
            version: 2,
            guardians: [
              { gid: IDS.guardianA, key: w.guardianA },
              { gid: IDS.guardianB, key: b2 },
            ],
          }),
          OK('roster-updated'),
        )
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(b2, { gid: IDS.guardianB, seq: 2, iat: mon(9, 5) }), OK('statement-recorded'))
        .decide({ locked: true })
        .ingest(
          w.guardianRoster({
            version: 3,
            guardians: [
              { gid: IDS.guardianA, key: a2 },
              { gid: IDS.guardianB, key: b2 },
            ],
          }),
          OK('roster-updated'),
        )
        .decide({ locked: true })
        .ingest(w.grant(w.guardianA, { seq: 3 }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.revoke(b2, { gid: IDS.guardianB, seq: 3, iat: mon(9, 10) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' });
    },
  },
  {
    name: 'alcance-por-aula',
    build: () => {
      const sc = new Scenario(
        'alcance-por-aula',
        'Una autorización limitada a otra aula no habilita bloqueos de esta.',
      );
      const w = sc.world;
      baseline(sc, { grantA: false }).ingest(
        w.grant(w.guardianA, { classroomIds: ['aula-9z'] }),
        OK('statement-recorded'),
      );
      return lockAt830(sc).decide({ locked: false, reason: 'NO_AUTHORIZATION' });
    },
  },
  {
    name: 'varias-sesiones',
    build: () => {
      const sc = new Scenario(
        'varias-sesiones',
        'Dos sesiones a la vez: el bloqueo dura hasta la última; desbloquear una deja la otra.',
      );
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(10) }), OK('session-started'))
        .ingest(w.lock({ sessionId: 's-2', iat: mon(8, 30), exp: mon(12) }), OK('session-started'))
        .decide({ locked: true, lockedUntil: mon(12), nextChangeAt: mon(10) })
        .at(mon(8, 35))
        .ingest(w.unlock({ sessionId: 's-2', iat: mon(8, 35) }), OK('session-ended'))
        .decide({ locked: true, lockedUntil: mon(10) });
    },
  },
  {
    name: 'orden-de-declaraciones-del-tutor',
    build: () => {
      const sc = new Scenario(
        'orden-de-declaraciones-del-tutor',
        'Vale la última declaración de cada tutor por número de secuencia; en un empate prevalece la revocación.',
      );
      const w = sc.world;
      lockAt830(baseline(sc));
      return sc
        .ingest(w.grant(w.guardianA, { seq: 3 }), OK('statement-recorded'))
        .ingest(w.grant(w.guardianA, { seq: 2 }), ERR('STALE'))
        .ingest(w.revoke(w.guardianA, { seq: 3 }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianA, { seq: 3 }), OK('no-op'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianA, { seq: 4 }), OK('statement-recorded'))
        .decide({ locked: true });
    },
  },
  {
    name: 'hora-automatica-desconocida',
    build: () => {
      const sc = new Scenario(
        'hora-automatica-desconocida',
        'Si la plataforma no puede saber si la hora es automática, no se confía en el reloj del sistema.',
      );
      lockAt830(baseline(sc));
      sc.dev.autoTime = null;
      return sc.at(mon(9)).decide({ locked: true, wallTrusted: false, quality: 'synced' });
    },
  },
];
