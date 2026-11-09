// Escenarios de punta a punta. Cada uno se ejecuta como prueba y además se graba como vector de
// conformidad (vectors/conformance.json) que las implementaciones Swift y Kotlin deben reproducir.
// Los valores esperados están escritos a mano; donde interviene la deriva del reloj se indica el cálculo.
// El vector guarda además la decisión completa y el resumen del estado de cada paso.

import { canonicalize } from '../src/canonical-json.ts';
import { MAX_SEQ_STEP } from '../src/engine.ts';
import {
  DAY,
  HOUR,
  IDS,
  MINUTE,
  SECOND,
  Scenario,
  art,
  mon,
  newKey,
  rawJws,
  schoolWeek,
  signAs,
  splice,
  type GuardianSpec,
  type IngestExpect,
} from './helpers.ts';

const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Último carácter de una firma de 64 bytes con los 4 bits sobrantes en 1: mismos bytes, codificación no canónica. */
const nonCanonicalLast = (c: string) => B64U[B64U.indexOf(c) + 1] as string;
const OK = (effect: string): IngestExpect => ({ ok: true, effect });
const ERR = (error: string): IngestExpect => ({ ok: false, error });
const tue = (h: number, mi = 0) => art(2026, 11, 10, h, mi);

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

function twoTeachers(sc: Scenario) {
  return [
    { tid: IDS.teacherId, key: sc.world.teacher },
    { tid: IDS.teacher2Id, key: sc.world.teacher2 },
  ];
}

export interface ScenarioDef {
  readonly name: string;
  readonly build: () => Scenario;
}

function def(name: string, description: string, build: (sc: Scenario) => Scenario, o: ConstructorParameters<typeof Scenario>[2] = {}): ScenarioDef {
  return { name, build: () => build(new Scenario(name, description, o)) };
}

export const SCENARIOS: readonly ScenarioDef[] = [
  // ---------------------------------------------------------------- QA
  def(
    'qa01-bloqueo-con-dos-llaves',
    'El tutor autoriza lun–vie 8–13 h y el docente bloquea a las 8:30: queda bloqueado hasta las 13:00, no hasta las 13:30 que pidió el docente.',
    (sc) => {
      baseline(sc).decide({ locked: false, reason: 'NO_SESSION', quality: 'synced', wallTrusted: true });
      return lockAt830(sc).decide({
        locked: true,
        reason: 'LOCKED',
        lockedUntil: mon(13),
        nextChangeAt: mon(13),
        quality: 'synced',
        wallTrusted: true,
        wallTampered: false,
        now: mon(8, 30, 0, 100),
      });
    },
  ),
  def('qa02-modo-avion', 'Sin red desde las 8:30: el bloqueo persiste igual durante toda la mañana.', (sc) => {
    lockAt830(baseline(sc));
    for (const h of [9, 10, 11, 12]) sc.at(mon(h)).observe().decide({ locked: true, lockedUntil: mon(13), quality: 'synced' });
    return sc;
  }),
  def(
    'qa03-desbloqueo-exacto-sin-red',
    'Sin red y con el reloj verificado, el desbloqueo ocurre exactamente a las 13:00:00.000.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(12, 59, 59, 999))
        .decide({ locked: true })
        .at(mon(13))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', lockedUntil: null, nextChangeAt: null }),
  ),
  def(
    'qa03-desbloqueo-sin-hora-automatica',
    // Ancla 08:30:00.050; a las 13:00:05 transcurrieron 16 204 900 ms → deriva 3241 ms → lo = 13:00:01.709 ≥ 13:00.
    'Si el alumno apaga la hora automática se usa la cota inferior: desbloquea a las 13:00 con unos 3 s de margen por deriva.',
    (sc) =>
      lockAt830(baseline(sc))
        .tap((s) => {
          s.dev.autoTime = false;
        })
        .at(mon(9))
        .observe()
        .decide({ locked: true, wallTrusted: false, quality: 'synced' })
        .at(mon(13))
        .decide({ locked: true })
        .at(mon(13, 0, 5))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', lo: mon(13, 0, 1, 709) }),
  ),
  def(
    'qa04-adelantar-el-reloj',
    'El alumno pone 13:01 a las 9:00: se detecta, el bloqueo sigue y una sincronización no "lava" un reloj que sigue mal.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(9))
        .tap((s) => s.dev.setWall(mon(13, 1)))
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), wallTampered: true, wallTrusted: false, quality: 'synced' })
        .at(mon(10))
        .sync()
        .decide({ locked: true, wallTampered: true })
        .at(mon(12, 59))
        .decide({ locked: true })
        .at(mon(13, 0, 5))
        .decide({ locked: false }),
  ),
  def('qa04-atrasar-el-reloj', 'Atrasar el reloj tampoco cambia nada: el desbloqueo sigue a las 13:00 reales.', (sc) =>
    lockAt830(baseline(sc))
      .at(mon(9))
      .tap((s) => s.dev.setWall(mon(5)))
      .observe()
      .decide({ locked: true, lockedUntil: mon(13), wallTampered: true })
      .at(mon(13, 0, 5))
      .decide({ locked: false }),
  ),
  def(
    'qa05-reinicio-sin-red-politica-estricta',
    // Piso al apagar (10:00): 08:30:00.050 + 5 399 900 − 1080 = 09:59:58.870. Arranca 10:02:05 con mono 5000.
    // 13:02:30 → mono 10 830 000, deriva 2166 → lo = 13:00:26.704.
    'Política por defecto: tras reiniciar sin red no se usa el reloj del sistema; el bloqueo se extiende lo que duró el apagado (2 min).',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(10))
        .observe()
        .tap((s) => s.dev.reboot(2 * MINUTE))
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), quality: 'degraded', wallTrusted: false })
        .at(mon(13))
        .decide({ locked: true })
        .at(mon(13, 2, 30))
        .decide({ locked: false, lo: mon(13, 0, 26, 704) }),
  ),
  def(
    'qa05-reinicio-sin-red-confiando-en-el-reloj',
    'Política opcional trustWallAfterReboot: el bloqueo vuelve al arrancar y termina exactamente a las 13:00.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(10))
        .observe()
        .tap((s) => s.dev.reboot(2 * MINUTE))
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), quality: 'wall-corroborated', wallTrusted: true })
        .at(mon(12, 59, 59, 999))
        .decide({ locked: true })
        .at(mon(13))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW' }),
    { policy: { trustWallAfterReboot: true } },
  ),
  def(
    'qa05-reinicio-sin-red-reloj-manipulado',
    // Piso 09:59:58.870, arranca 10:10:05. 13:09:00 → lo 12:58:56.722; 13:10:30 → lo 13:00:26.704.
    'Pone 13:01 y reinicia sin red: no se confía en el reloj; el bloqueo dura como mucho el tiempo que estuvo apagado de más (10 min).',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(10))
        .tap((s) => s.dev.setWall(mon(13, 1)))
        .observe()
        .tap((s) => s.dev.reboot(10 * MINUTE))
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), quality: 'degraded', wallTrusted: false, wallTampered: true })
        .at(mon(11))
        .ingest(sc.world.lock({ sessionId: 's-1100', iat: mon(11), exp: mon(11, 40) }), OK('session-started'))
        .at(mon(13, 9))
        .decide({ locked: true, lo: mon(12, 58, 56, 722) })
        .at(mon(13, 10, 30))
        .decide({ locked: false }),
    { policy: { trustWallAfterReboot: true } },
  ),
  def(
    'qa05-reloj-atrasado-al-arrancar',
    'Si al arrancar el reloj del sistema quedó antes que la última hora vista, se marca como manipulado.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(10))
        .observe()
        .tap((s) => {
          s.dev.reboot(MINUTE);
          s.dev.setWall(mon(9));
        })
        .observe()
        .decide({ locked: true, quality: 'degraded', wallTampered: true }),
  ),
  def(
    'qa05-cambio-de-hora-sin-observar-antes-de-reiniciar',
    'El alumno adelanta 4 h y reinicia antes de que la app lo vea: con la política por defecto no gana nada.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(9))
        .observe()
        .tap((s) => {
          s.dev.setWall(mon(13, 0, 30));
          s.dev.reboot(MINUTE);
        })
        .observe()
        .decide({ locked: true, quality: 'degraded', wallTrusted: false, wallTampered: false })
        .sync()
        .decide({ locked: true, quality: 'synced', wallTrusted: false, wallTampered: true }),
  ),
  // ---------------------------------------------------------------- reloj: regresiones de la revisión
  def(
    'reloj-lectura-vieja-no-es-reinicio',
    'Dos llamadas de la plataforma aplicadas fuera de orden (monotónico 1 s atrás, mismo arranque): se ignora la lectura vieja y nada cambia.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(9))
        .observe()
        .tap((s) => {
          const env = s.dev.env();
          s.observe({ ...env, monoMs: env.monoMs - SECOND, wallMs: env.wallMs - SECOND });
        })
        .decide({ locked: true, quality: 'synced', now: mon(9), lockedUntil: mon(13) }),
  ),
  def(
    'reloj-id-de-arranque-cambia-sin-reiniciar',
    // Ambiguo: lo continúa desde la última vista sin acreditar el uptime → 08:59:59.590.
    'Cambia el identificador de arranque pero el monotónico sigue: no se acredita el uptime (antes adelantaba el reloj días).',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(9))
        .observe()
        .tap((s) => {
          s.dev.boot += 1;
        })
        .observe()
        .decide({ locked: true, lockedUntil: mon(13), quality: 'degraded', wallTrusted: false, lo: mon(8, 59, 59, 590) })
        .sync()
        .decide({ locked: true, quality: 'synced', wallTrusted: true, now: mon(9, 0, 0, 100) }),
  ),
  def(
    'reloj-primera-lectura-tardia-tras-reiniciar',
    // Arranca a las 10:31 pero la app ve el primer env con mono = 30 min: se acreditan solo 10 min.
    // lo(13:21:00) = 12:59:56.710 (bloqueado); lo(13:21:10) = 13:00:06.708 (libre).
    'Tras un reinicio se acreditan como mucho 10 min de uptime: un reinicio falso no puede adelantar el reloj más que eso.',
    (sc) =>
      lockAt830(baseline(sc))
        .at(mon(10))
        .observe()
        .tap((s) => s.dev.reboot(MINUTE, 30 * MINUTE))
        .observe()
        .decide({ locked: true, quality: 'degraded', lockedUntil: mon(13) })
        .at(mon(13, 21))
        .decide({ locked: true, lo: mon(12, 59, 56, 710) })
        .at(mon(13, 21, 10))
        .decide({ locked: false }),
  ),
  def(
    'reloj-sincronizacion-que-atrasa',
    'Una respuesta pre-firmada con una hora vieja que contradice la cota inferior se ignora: nadie puede atrasar el reloj para extender un bloqueo.',
    (sc) => {
      lockAt830(baseline(sc)).at(mon(12));
      const nonce = sc.beginSync();
      return sc
        .ingest(sc.world.timeAttestation(mon(8, 45), nonce), OK('time-anchored'))
        .decide({ locked: true, quality: 'synced', wallTrusted: true, now: mon(12) })
        .at(mon(13))
        .decide({ locked: false });
    },
  ),
  def(
    'reloj-sincronizacion-lenta-tras-reiniciar',
    'Tras reiniciar, una sincronización demorada (> 10 s) o una hora sin nonce solo dan cota inferior: no vuelven a habilitar el reloj del sistema.',
    (sc) => {
      lockAt830(baseline(sc)).at(mon(10)).observe();
      sc.dev.reboot(2 * MINUTE);
      sc.observe().decide({ quality: 'degraded', wallTrusted: false });
      const nonce = sc.beginSync();
      sc.dev.advance(5_500);
      const late = sc.world.timeAttestation(sc.dev.trueTime, nonce);
      sc.dev.advance(5_600);
      return sc
        .ingest(late, OK('time-anchored'))
        .decide({ locked: true, quality: 'lower-bound', wallTrusted: false })
        .ingest(sc.world.timeAttestation(sc.dev.trueTime), OK('time-anchored'))
        .decide({ quality: 'lower-bound', wallTrusted: false })
        .sync()
        .decide({ locked: true, quality: 'synced', wallTrusted: true });
    },
  ),
  def(
    'reloj-verificacion-con-ida-y-vuelta-larga',
    'Con 4 s de ida y vuelta, un reloj 7 s adelantado no se verifica (cota: t + rtt/2 + 5 s): estirar la sincronización no da ventaja.',
    (sc) =>
      sc
        .tap((s) => s.dev.setWall(mon(7, 50) + 7 * SECOND))
        .observe()
        .sync(4_000)
        .decide({ quality: 'synced', wallTrusted: false, wallTampered: true }),
  ),
  def(
    'reloj-saltos-chicos',
    'Un salto de 4 s se tolera; acumulando 6 s respecto de la referencia se marca como manipulado.',
    (sc) =>
      baseline(sc)
        .at(mon(8))
        .tap((s) => s.dev.setWall(s.dev.trueTime + 4 * SECOND))
        .observe()
        .decide({ wallTampered: false, wallTrusted: true })
        .tap((s) => s.dev.setWall(s.dev.trueTime + 6 * SECOND))
        .observe()
        .decide({ wallTampered: true, wallTrusted: false }),
  ),
  def(
    'reloj-salto-tras-dos-dias-sin-red',
    // Tras 2 días sin sincronizar, la tolerancia a saltos sigue en 5 s + 5 s (antes crecía a ~39 s).
    'Dos días sin red: un salto de 9 s del reloj se tolera, uno de 11 s se detecta.',
    (sc) =>
      baseline(sc)
        .at(art(2026, 11, 11, 7, 50))
        .observe()
        .tap((s) => s.dev.setWall(s.dev.trueTime + 9 * SECOND))
        .observe()
        .decide({ wallTampered: false })
        .tap((s) => s.dev.setWall(s.dev.trueTime + 11 * SECOND))
        .observe()
        .decide({ wallTampered: true }),
  ),
  def(
    'reloj-incorrecto-antes-de-sincronizar',
    'Reloj adelantado 2 h desde antes de instalar: la primera sincronización lo detecta y nunca se usa.',
    (sc) => {
      sc.dev.setWall(mon(9, 50));
      baseline(sc).decide({ locked: false, reason: 'NO_SESSION', quality: 'synced', wallTrusted: false, wallTampered: true });
      lockAt830(sc).decide({ locked: true, wallTampered: true }).at(mon(10)).observe();
      sc.dev.reboot(10 * MINUTE);
      return sc.observe().decide({ locked: true, quality: 'degraded', wallTrusted: false }).at(mon(13)).decide({ locked: true });
    },
    { policy: { trustWallAfterReboot: true } },
  ),
  def(
    'atestaciones-de-hora-viejas-o-ajenas',
    'Repetir una hora firmada vieja no atrasa el reloj; una con nonce que nadie pidió solo cuenta como cota inferior.',
    (sc) =>
      lockAt830(baseline(sc))
        .ingest(sc.world.timeAttestation(mon(7)), OK('time-anchored'))
        .decide({ locked: true, quality: 'synced', wallTrusted: true, lockedUntil: mon(13) })
        .ingest(sc.world.timeAttestation(mon(8, 30), 'nonce-que-nadie-pidio-01'), OK('time-anchored'))
        .decide({ locked: true, quality: 'synced' })
        .ingest(sc.world.timeAttestation(sc.dev.trueTime + MINUTE), OK('time-anchored'))
        .decide({ locked: true, quality: 'lower-bound' }),
  ),
  def(
    'sin-hora-confiable',
    'Sin ninguna hora firmada no se acepta ningún bloqueo; con solo una cota inferior sí, pero sin confiar en el reloj del sistema.',
    (sc) => {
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
  ),
  def(
    'hora-automatica-desconocida',
    'Si la plataforma no puede saber si la hora es automática, no se confía en el reloj del sistema.',
    (sc) =>
      lockAt830(baseline(sc))
        .tap((s) => {
          s.dev.autoTime = null;
        })
        .at(mon(9))
        .decide({ locked: true, wallTrusted: false, quality: 'synced' }),
  ),
  // ---------------------------------------------------------------- tutores
  def(
    'oposicion-de-un-tutor',
    'Padres separados (política "cualquiera"): si uno revoca, no hay bloqueo aunque el otro vuelva a autorizar; vuelve cuando quien se opuso autoriza.',
    (sc) => {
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
  ),
  def(
    'politica-ambos-tutores',
    'Con orden judicial que exige a ambos: hace falta la firma de los dos y rige la intersección de sus ventanas.',
    (sc) => {
      const w = sc.world;
      lockAt830(baseline(sc, { guardians: bothGuardians(sc), grantPolicy: 'all' })).decide({ locked: false, reason: 'NO_AUTHORIZATION' });
      return sc
        .ingest(w.grant(w.guardianB, { gid: IDS.guardianB, windows: schoolWeek(8, 12) }), OK('statement-recorded'))
        .decide({ locked: true, lockedUntil: mon(12) })
        .at(mon(12))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW' });
    },
  ),
  def(
    'tutor-suspendido',
    'Si la escuela registra que un progenitor tiene la responsabilidad parental suspendida, su revocación deja de contar.',
    (sc) => {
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
  ),
  def(
    'cambio-de-etiqueta-conserva-la-oposicion',
    'Si la escuela vuelve a registrar al mismo tutor (misma clave) con otro gid, su revocación sigue valiendo; solo esa clave la levanta.',
    (sc) => {
      const w = sc.world;
      lockAt830(baseline(sc, { guardians: bothGuardians(sc) }));
      return sc
        .at(mon(9))
        .ingest(w.revoke(w.guardianB, { gid: IDS.guardianB, iat: mon(9) }), OK('statement-recorded'))
        .ingest(
          w.guardianRoster({
            version: 2,
            guardians: [
              { gid: IDS.guardianA, key: w.guardianA },
              { gid: 'tut-0b', key: w.guardianB },
            ],
          }),
          OK('roster-updated'),
        )
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianB, { gid: 'tut-0b', seq: 1, iat: mon(9, 4) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianB, { gid: 'tut-0b', seq: 2, iat: mon(9, 5) }), OK('statement-recorded'))
        .decide({ locked: true });
    },
  ),
  def(
    'rotacion-de-claves-de-tutores',
    'Rotar la clave de un tutor no borra su oposición, y la clave nueva no puede levantarla (REVOCATION_HELD). Solo una baja explícita del padrón la quita.',
    (sc) => {
      const w = sc.world;
      const b2 = newKey();
      const a2 = newKey();
      lockAt830(baseline(sc, { guardians: bothGuardians(sc) })).decide({ locked: true });
      return sc
        .at(mon(9))
        .ingest(w.revoke(w.guardianB, { gid: IDS.guardianB, iat: mon(9) }), OK('statement-recorded'))
        .ingest(
          w.guardianRoster({ version: 2, guardians: [{ gid: IDS.guardianA, key: w.guardianA }, { gid: IDS.guardianB, key: b2 }] }),
          OK('roster-updated'),
        )
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(b2, { gid: IDS.guardianB, seq: 2, iat: mon(9, 5) }), ERR('REVOCATION_HELD'))
        .ingest(w.revoke(b2, { gid: IDS.guardianB, seq: 2, iat: mon(9, 5) }), ERR('REVOCATION_HELD'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(
          w.guardianRoster({ version: 3, guardians: [{ gid: IDS.guardianA, key: w.guardianA }, { gid: 'tut-b2', key: b2 }] }),
          OK('roster-updated'),
        )
        .decide({ locked: true })
        .ingest(w.grant(b2, { gid: 'tut-b2', seq: 1, iat: mon(9, 10) }), OK('statement-recorded'))
        .ingest(
          w.guardianRoster({ version: 4, guardians: [{ gid: IDS.guardianA, key: a2 }, { gid: 'tut-b2', key: b2 }] }),
          OK('roster-updated'),
        )
        .decide({ locked: true })
        .ingest(w.grant(w.guardianA, { seq: 3 }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.revoke(b2, { gid: 'tut-b2', seq: 2, iat: mon(9, 15) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' });
    },
  ),
  def(
    'autorizacion-de-clave-rotada-no-vale',
    'Si la escuela rota la clave del único tutor, su autorización firmada con la clave vieja deja de valer hasta que firme con la nueva.',
    (sc) => {
      const w = sc.world;
      const a2 = newKey();
      return lockAt830(baseline(sc))
        .decide({ locked: true })
        .ingest(w.guardianRoster({ version: 2, guardians: [{ gid: IDS.guardianA, key: a2 }] }), OK('roster-updated'))
        .decide({ locked: false, reason: 'NO_AUTHORIZATION' })
        .ingest(w.grant(a2, { seq: 2, iat: mon(8, 40) }), OK('statement-recorded'))
        .decide({ locked: true });
    },
  ),
  def(
    'baja-de-tutor-quita-su-oposicion',
    'Una baja explícita del padrón (visible y notificada) elimina las declaraciones de ese tutor.',
    (sc) => {
      const w = sc.world;
      lockAt830(baseline(sc, { guardians: bothGuardians(sc) }));
      return sc
        .at(mon(9))
        .ingest(w.revoke(w.guardianB, { gid: IDS.guardianB, iat: mon(9) }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.guardianRoster({ version: 2 }), OK('roster-updated'))
        .decide({ locked: true });
    },
  ),
  def(
    'orden-de-declaraciones-del-tutor',
    'Vale la última declaración de cada tutor por número de secuencia; en un empate prevalece la revocación; el seq no puede saltar más de 2^20.',
    (sc) => {
      const w = sc.world;
      lockAt830(baseline(sc));
      return sc
        .ingest(w.grant(w.guardianA, { seq: 3 }), OK('statement-recorded'))
        .ingest(w.grant(w.guardianA, { seq: 2 }), ERR('STALE'))
        .ingest(w.revoke(w.guardianA, { seq: 3 }), OK('statement-recorded'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianA, { seq: 3 }), OK('no-op'))
        .decide({ locked: false, reason: 'REVOKED_BY_GUARDIAN' })
        .ingest(w.grant(w.guardianA, { seq: 4 + MAX_SEQ_STEP }), ERR('POLICY_LIMIT'))
        .ingest(w.grant(w.guardianA, { seq: 3 + MAX_SEQ_STEP }), OK('statement-recorded'))
        .decide({ locked: true });
    },
  ),
  def('alcance-por-aula', 'Una autorización limitada a otra aula no habilita bloqueos de esta.', (sc) => {
    const w = sc.world;
    baseline(sc, { grantA: false }).ingest(w.grant(w.guardianA, { classroomIds: ['aula-9z'] }), OK('statement-recorded'));
    return lockAt830(sc).decide({ locked: false, reason: 'NO_AUTHORIZATION' });
  }),
  def(
    'ventanas-separadas-y-plan',
    'Ventanas 8–10 y 11–13 h: no pueden ser contiguas ni repetir aulas; un bloqueo de 9 a 12 bloquea en dos tramos y el plan los informa.',
    (sc) => {
      const w = sc.world;
      baseline(sc, { grantA: false })
        .ingest(w.grant(w.guardianA, { windows: schoolWeek() }), ERR('POLICY_LIMIT'))
        .ingest(w.grant(w.guardianA, { windows: [[mon(8), mon(13)], [mon(13), mon(18)]] }), ERR('SCHEMA'))
        .ingest(w.grant(w.guardianA, { windows: [[mon(8), mon(10)]], classroomIds: ['aula-3b', 'aula-3b'] }), ERR('SCHEMA'))
        .ingest(w.grant(w.guardianA, { windows: [[mon(8), mon(10)], [mon(11), mon(13)]] }), OK('statement-recorded'))
        .at(mon(8, 30))
        .sync()
        .ingest(w.lock({ sessionId: 's-plan', iat: mon(8, 30), nbf: mon(9), exp: mon(12) }), OK('session-started'))
        .decide({ locked: false, reason: 'SESSION_PENDING', nextChangeAt: mon(9) })
        .plan(DAY, [
          { classroomId: IDS.classroomId, sessionId: 's-plan', start: mon(9), end: mon(10) },
          { classroomId: IDS.classroomId, sessionId: 's-plan', start: mon(11), end: mon(12) },
        ]);
      return sc
        .at(mon(9))
        .decide({ locked: true, lockedUntil: mon(10) })
        .at(mon(10, 30))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', nextChangeAt: mon(11) })
        .at(mon(11))
        .decide({ locked: true, lockedUntil: mon(12) });
    },
    { policy: { maxWindowsPerGrant: 2 } },
  ),
  // ---------------------------------------------------------------- firmas y formato
  def(
    'firmas-de-otro-rol',
    'Cada mensaje solo vale con la clave de su rol: un docente no firma autorizaciones, un tutor no da órdenes, nadie se hace pasar por otro.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      return sc
        .ingest(w.grant(w.teacher), ERR('UNKNOWN_SIGNER'))
        .ingest(w.lock({ sessionId: 's-x', iat: t, exp: t + HOUR, key: w.guardianA }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.timeAttestation(t, undefined, w.school), ERR('UNKNOWN_SIGNER'))
        .ingest(w.guardianRoster({ version: 2, signer: w.time }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.classroomRoster({ version: 2, signer: w.teacher }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.lock({ sessionId: 's-x', iat: t, exp: t + HOUR, key: w.outsider }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.classroomRoster({ version: 2, teachers: twoTeachers(sc) }), OK('classroom-updated'))
        .ingest(w.lock({ sessionId: 's-y', iat: t, exp: t + HOUR, tid: IDS.teacher2Id }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.grant(w.guardianA, { gid: IDS.guardianB }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.grant(w.guardianA, { studentId: 'alu-ajeno' }), ERR('WRONG_SCOPE'))
        .ingest(w.revoke(w.guardianA, { studentId: 'alu-ajeno' }), ERR('WRONG_SCOPE'))
        .ingest(w.guardianRoster({ version: 3, studentId: 'alu-ajeno' }), ERR('WRONG_SCOPE'))
        .ingest(w.guardianRoster({ version: 3, schoolId: 'esc-sur' }), ERR('WRONG_SCOPE'))
        .ingest(w.classroomRoster({ version: 3, schoolId: 'esc-sur' }), ERR('WRONG_SCOPE'))
        .ingest(w.lock({ sessionId: 's-z', iat: t, exp: t + HOUR, schoolId: 'esc-sur' }), ERR('WRONG_SCOPE'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'firmas-alteradas-y-esquemas-invalidos',
    'Una firma válida de otro mensaje no sirve (BAD_SIGNATURE) en ningún tipo; y cada tipo rechaza cargas mal formadas (SCHEMA).',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      const base = { v: 1, schoolId: IDS.schoolId, studentId: IDS.studentId };
      return sc
        .ingest(splice(w.guardianRoster({ version: 2 }), w.guardianRoster({ version: 3 })), ERR('BAD_SIGNATURE'))
        .ingest(splice(w.classroomRoster({ version: 2 }), w.classroomRoster({ version: 3 })), ERR('BAD_SIGNATURE'))
        .ingest(splice(w.grant(w.guardianA, { seq: 2 }), w.grant(w.guardianA, { seq: 3 })), ERR('BAD_SIGNATURE'))
        .ingest(splice(w.revoke(w.guardianA, { seq: 2 }), w.revoke(w.guardianA, { seq: 3 })), ERR('BAD_SIGNATURE'))
        .ingest(
          splice(w.lock({ sessionId: 's-1', iat: t, exp: t + HOUR }), w.lock({ sessionId: 's-2', iat: t, exp: t + HOUR })),
          ERR('BAD_SIGNATURE'),
        )
        .ingest(splice(w.timeAttestation(t), w.timeAttestation(t + HOUR)), ERR('BAD_SIGNATURE'))
        .ingest(
          signAs(w.school, 'af-guardians+jws', { ...base, version: 2, iat: t, grantPolicy: 'some', guardians: [] }),
          ERR('SCHEMA'),
        )
        .ingest(
          signAs(w.school, 'af-classroom+jws', {
            v: 1,
            schoolId: IDS.schoolId,
            classroomId: IDS.classroomId,
            version: 2,
            iat: t,
            teachers: [{ tid: 'doc-x' }],
            students: [],
          }),
          ERR('SCHEMA'),
        )
        .ingest(signAs(w.guardianA, 'af-revoke+jws', { ...base, gid: IDS.guardianA, seq: 2 }), ERR('SCHEMA'))
        .ingest(
          signAs(w.teacher, 'af-cmd+jws', {
            v: 1,
            cmdId: 'cmd-1',
            schoolId: IDS.schoolId,
            classroomId: IDS.classroomId,
            tid: IDS.teacherId,
            action: 'pause',
            sessionId: 's-1',
            iat: t,
          }),
          ERR('SCHEMA'),
        )
        .ingest(w.lock({ sessionId: 's-vacio', iat: t, exp: t }), ERR('SCHEMA'))
        .ingest(w.lock({ sessionId: 's-nbf', iat: t, nbf: t - MINUTE, exp: t + HOUR }), ERR('SCHEMA'))
        .ingest(
          signAs(w.school, 'af-guardians+jws', {
            ...base,
            version: 2,
            iat: t,
            grantPolicy: 'any',
            guardians: [{ gid: IDS.guardianA, jwk: { ...w.guardianA.jwk, y: w.guardianA.jwk.x }, status: 'active' }],
          }),
          ERR('SCHEMA'),
        )
        .ingest(signAs(w.time, 'af-time+jws', { v: 1, t, nonce: 'corto' }), ERR('SCHEMA'))
        .ingest(signAs(w.time, 'af-time+jws', { v: 2, t }), ERR('SCHEMA'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'tokens-malformados',
    'Rechazo de alg "none"/HMAC, claves embebidas, tipos desconocidos, JSON no canónico, firmas cambiadas y basura.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      const good = w.lock({ sessionId: 's-1', iat: t, exp: t + HOUR });
      const [h, , s] = good.split('.') as [string, string, string];
      const kid = w.teacher.kid;
      const header = (alg: string, typ = 'af-cmd+jws') => canonicalize({ alg, kid, typ });
      const withJwk = canonicalize({ alg: 'ES256', jwk: { ...w.outsider.jwk }, kid, typ: 'af-cmd+jws' });
      return sc
        .ingest(rawJws(header('none'), '{"v":1}'), ERR('UNSUPPORTED_ALG'))
        .ingest(rawJws(header('HS256'), '{"v":1}'), ERR('UNSUPPORTED_ALG'))
        .ingest(rawJws(`{"alg":{"toString":1},"kid":"${kid}","typ":"af-cmd+jws"}`, '{"v":1}'), ERR('UNSUPPORTED_ALG'))
        .ingest(rawJws(withJwk, '{"v":1}'), ERR('MALFORMED'))
        .ingest(rawJws(header('ES256', 'af-otro+jws'), '{"v":1}'), ERR('UNKNOWN_TYPE'))
        .ingest(rawJws(`{"alg":"ES256","kid":"corto","typ":"af-cmd+jws"}`, '{"v":1}'), ERR('MALFORMED'))
        .ingest(rawJws('null', '{"v":1}'), ERR('MALFORMED'))
        .ingest(rawJws('[]', '{"v":1}'), ERR('MALFORMED'))
        .ingest(rawJws(header('ES256'), 'null'), ERR('MALFORMED'))
        .ingest(rawJws(header('ES256'), '{ "v": 1 }'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":1,"v":1}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":1.0}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":"é"}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":"\\ud800"}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(header('ES256'), '{"v":[[[[[[[[1]]]]]]]]}'), ERR('NON_CANONICAL'))
        .ingest(rawJws(`{"kid":"${kid}","alg":"ES256","typ":"af-cmd+jws"}`, '{"v":1}'), ERR('NON_CANONICAL'))
        .ingest(`${good.split('.').slice(0, 2).join('.')}.AAAA`, ERR('MALFORMED'))
        .ingest(`${h}=.${good.split('.')[1]}.${s}`, ERR('MALFORMED'))
        .ingest(`ñ${good}`, ERR('MALFORMED'))
        .ingest('esto-no-es-un-jws', ERR('MALFORMED'))
        .ingest('x'.repeat(70_000), ERR('TOO_LARGE'))
        .ingest('é'.repeat(70_000), ERR('MALFORMED'))
        .ingest(good.slice(0, -1) + nonCanonicalLast(good.slice(-1)), ERR('MALFORMED'))
        .decide({ locked: false, reason: 'NO_SESSION' })
        .ingest(good, OK('session-started'))
        .decide({ locked: true });
    },
  ),
  def(
    'sin-padrones',
    'Sin padrón de tutores no se aceptan declaraciones y no hay bloqueo; sin padrón de aula no se aceptan órdenes.',
    (sc) => {
      const w = sc.world;
      return sc
        .observe()
        .ingest(w.grant(w.guardianA), ERR('NO_GUARDIAN_ROSTER'))
        .ingest(w.lock({ sessionId: 's-1', iat: mon(7, 50), exp: mon(9) }), ERR('NO_CLASSROOM_ROSTER'))
        .ingest(w.classroomRoster(), OK('classroom-updated'))
        .ingest(w.lock({ sessionId: 's-1', iat: mon(7, 50), exp: mon(9), classroomId: 'aula-zz' }), ERR('NO_CLASSROOM_ROSTER'))
        .sync()
        .ingest(w.lock({ sessionId: 's-1', iat: mon(7, 50), exp: mon(9) }), OK('session-started'))
        .at(mon(8))
        .decide({ locked: false, reason: 'NO_GUARDIAN_ROSTER' });
    },
  ),
  def('rollback-de-padrones', 'No se puede volver a una versión anterior de un padrón.', (sc) => {
    const w = sc.world;
    return sc
      .observe()
      .ingest(w.guardianRoster({ version: 2 }), OK('roster-updated'))
      .ingest(w.guardianRoster({ version: 1 }), ERR('ROLLBACK'))
      .ingest(w.guardianRoster({ version: 2 }), OK('no-op'))
      .ingest(w.classroomRoster({ version: 3 }), OK('classroom-updated'))
      .ingest(w.classroomRoster({ version: 2 }), ERR('ROLLBACK'))
      .ingest(w.classroomRoster({ version: 3 }), OK('no-op'));
  }),
  def(
    'limites-de-politica',
    'Topes de seguridad: vigencia de la autorización, largo de ventana, duración de sesión, anticipación, iat futuro y vencimiento.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const t = mon(8, 30);
      return sc
        .ingest(w.grant(w.guardianA, { seq: 2, validUntil: art(2026, 11, 18, 0) }), ERR('POLICY_LIMIT'))
        .ingest(w.grant(w.guardianA, { seq: 2, windows: [[mon(7), mon(18)]] }), ERR('POLICY_LIMIT'))
        .ingest(w.lock({ sessionId: 's-largo', iat: t, exp: t + 7 * HOUR }), ERR('POLICY_LIMIT'))
        .ingest(w.lock({ sessionId: 's-lejos', iat: t, nbf: t + 8 * DAY, exp: t + 8 * DAY + HOUR }), ERR('POLICY_LIMIT'))
        .ingest(w.lock({ sessionId: 's-futuro', iat: t + 10 * MINUTE, exp: t + HOUR }), ERR('POLICY_LIMIT'))
        .ingest(w.lock({ sessionId: 's-viejo', iat: mon(7), exp: mon(8) }), ERR('EXPIRED'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  // ---------------------------------------------------------------- aulas y sesiones
  def(
    'alumno-sale-del-aula',
    'Si la escuela saca al alumno del aula, su sesión termina, el aula queda sin docentes y no se puede volver a un padrón viejo.',
    (sc) => {
      const w = sc.world;
      lockAt830(baseline(sc)).decide({ locked: true });
      return sc
        .ingest(w.classroomRoster({ version: 2, iat: mon(8, 35), students: ['alu-otro01'] }), OK('classroom-updated'))
        .decide({ locked: false, reason: 'NO_SESSION' })
        .ingest(w.lock({ sessionId: 's-2', iat: mon(8, 30), exp: mon(9, 30) }), ERR('UNKNOWN_SIGNER'))
        .ingest(w.classroomRoster({ version: 1 }), ERR('ROLLBACK'));
    },
  ),
  def('docente-dado-de-baja', 'Si el docente que abrió la sesión deja de figurar en el aula, su sesión termina.', (sc) => {
    const w = sc.world;
    lockAt830(baseline(sc));
    return sc
      .ingest(w.classroomRoster({ version: 2, teachers: [{ tid: IDS.teacher2Id, key: w.teacher2 }] }), OK('classroom-updated'))
      .decide({ locked: false, reason: 'NO_SESSION' });
  }),
  def(
    'sesion-extendida-por-el-mismo-docente',
    'El docente que abrió la sesión puede extenderla (iat mayor); otro docente no; si quien la abrió deja el aula, termina.',
    (sc) => {
      const w = sc.world;
      baseline(sc)
        .ingest(w.classroomRoster({ version: 2, teachers: twoTeachers(sc) }), OK('classroom-updated'))
        .at(mon(8, 30))
        .sync();
      const extend = w.lock({ sessionId: 's-1', iat: mon(8, 40), exp: mon(10, 30) });
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 30) }), OK('session-started'))
        .at(mon(8, 40))
        .ingest(extend, OK('session-updated'))
        .decide({ locked: true, lockedUntil: mon(10, 30) })
        .ingest(extend, OK('no-op'))
        .ingest(
          w.lock({ sessionId: 's-1', iat: mon(8, 41), exp: mon(11), key: w.teacher2, tid: IDS.teacher2Id }),
          ERR('WRONG_SCOPE'),
        )
        .ingest(w.classroomRoster({ version: 3, teachers: [{ tid: IDS.teacher2Id, key: w.teacher2 }] }), OK('classroom-updated'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'ordenes-de-otra-aula',
    'Un aula ajena no se guarda y sus docentes no pueden dar órdenes; en otra aula del alumno, el mismo sessionId es otra sesión.',
    (sc) => {
      const w = sc.world;
      const beto = { tid: IDS.teacher2Id, key: w.teacher2 };
      const t = mon(8, 30);
      return baseline(sc)
        .at(t)
        .sync()
        .ingest(w.classroomRoster({ classroomId: 'aula-9z', teachers: [beto], students: ['alu-otro01'] }), OK('no-op'))
        .ingest(w.unlock({ sessionId: 's-a', iat: t, classroomId: 'aula-9z', key: w.teacher2, tid: IDS.teacher2Id }), ERR('UNKNOWN_SIGNER'))
        .ingest(
          w.classroomRoster({ classroomId: 'aula-9z', version: 2, teachers: [beto], students: [IDS.studentId] }),
          OK('classroom-updated'),
        )
        .ingest(w.unlock({ sessionId: 's-a', iat: t, classroomId: 'aula-9z', key: w.teacher2, tid: IDS.teacher2Id }), OK('no-op'))
        .ingest(w.lock({ sessionId: 's-a', iat: t, exp: t + HOUR }), OK('session-started'))
        .decide({ locked: true, lockedUntil: t + HOUR })
        .ingest(w.unlock({ sessionId: 's-a', iat: t + 1, classroomId: 'aula-9z', key: w.teacher2, tid: IDS.teacher2Id }), OK('no-op'))
        .decide({ locked: true });
    },
  ),
  def(
    'repeticion-de-ordenes',
    'Reenviar una orden vieja no sirve: un bloqueo ya terminado no vuelve y un desbloqueo viejo no termina otra sesión.',
    (sc) => {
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
  ),
  def(
    'extension-no-entregada-tras-desbloqueo',
    'Una extensión que el teléfono nunca recibió no revive la sesión después del desbloqueo, ni siquiera pasado el exp original.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const extension = w.lock({ sessionId: 's-1', iat: mon(8, 35), exp: mon(12, 30) });
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 30) }), OK('session-started'))
        .at(mon(8, 40))
        .ingest(w.unlock({ sessionId: 's-1', iat: mon(8, 40) }), OK('session-ended'))
        .at(mon(9, 31))
        .sync()
        .ingest(extension, ERR('SESSION_ENDED'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'expiracion-natural-y-repeticion',
    'Una sesión vencida se recuerda: una extensión vieja que llega tarde no la revive.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9) }), OK('session-started'))
        .at(mon(9))
        .observe()
        .at(mon(9, 5))
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 35), exp: mon(10) }), ERR('SESSION_ENDED'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'desbloqueo-antes-que-bloqueo',
    'Si la red entrega el desbloqueo antes que el bloqueo, el bloqueo que llega después no se aplica.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 31)).sync();
      return sc
        .ingest(w.unlock({ sessionId: 's-1', iat: mon(8, 31) }), OK('no-op'))
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 30) }), ERR('SESSION_ENDED'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'desbloqueo-sin-hora-confiable',
    'Un desbloqueo anticipado recibido sin hora confiable se recuerda; su plazo se fija con la primera hora confiable.',
    (sc) => {
      const w = sc.world;
      return sc
        .observe()
        .ingest(w.guardianRoster(), OK('roster-updated'))
        .ingest(w.classroomRoster(), OK('classroom-updated'))
        .ingest(w.grant(w.guardianA), OK('statement-recorded'))
        .ingest(w.unlock({ sessionId: 's-1', iat: mon(7, 50) }), OK('no-op'))
        .sync()
        .ingest(w.lock({ sessionId: 's-1', iat: mon(7, 50), exp: mon(9) }), ERR('SESSION_ENDED'));
    },
  ),
  def(
    'inundacion-de-desbloqueos',
    'Muchos desbloqueos anticipados no desplazan el registro de una sesión terminada: se descartan primero los anticipados.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      const lock1 = w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 30) });
      sc.ingest(lock1, OK('session-started')).ingest(w.unlock({ sessionId: 's-1', iat: mon(8, 30) }), OK('session-ended'));
      for (let i = 0; i < 6; i++) sc.ingest(w.unlock({ sessionId: `basura-${i}`, iat: mon(8, 30) }), OK('no-op'));
      return sc.ingest(lock1, ERR('SESSION_ENDED')).decide({ locked: false, reason: 'NO_SESSION' });
    },
    { policy: { maxEndedSessions: 4 } },
  ),
  def(
    'ids-numericos-en-el-registro',
    'Varias sesiones que terminan juntas se registran en orden por clave (unidades UTF-16), también con IDs que parecen números.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      for (const id of ['10', '9', 'b']) sc.ingest(w.lock({ sessionId: id, iat: mon(8, 30), exp: mon(9, 30) }), OK('session-started'));
      return sc
        .ingest(w.classroomRoster({ version: 2, students: ['alu-otro01'] }), OK('classroom-updated'))
        .decide({ locked: false, reason: 'NO_SESSION' });
    },
  ),
  def(
    'varias-sesiones',
    'Dos sesiones a la vez: el bloqueo dura hasta la última; desbloquear una deja la otra.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(10) }), OK('session-started'))
        .ingest(w.lock({ sessionId: 's-2', iat: mon(8, 30), exp: mon(12) }), OK('session-started'))
        .decide({ locked: true, lockedUntil: mon(12), nextChangeAt: mon(12) })
        .at(mon(8, 35))
        .ingest(w.unlock({ sessionId: 's-2', iat: mon(8, 35) }), OK('session-ended'))
        .decide({ locked: true, lockedUntil: mon(10) });
    },
  ),
  def(
    'sesiones-consecutivas',
    'Una sesión planificada que empieza justo cuando termina otra: lockedUntil informa el fin del tramo continuo.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 30), exp: mon(9, 20) }), OK('session-started'))
        .ingest(w.lock({ sessionId: 's-2', iat: mon(8, 30), nbf: mon(9, 20), exp: mon(10, 40) }), OK('session-started'))
        .decide({ locked: true, lockedUntil: mon(10, 40), nextChangeAt: mon(10, 40) });
    },
  ),
  def(
    'bloqueo-fuera-del-horario-autorizado',
    'Una orden del docente a las 14:00 se registra pero no bloquea: está fuera de la ventana firmada por el tutor.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(14)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-tarde', iat: mon(14), exp: mon(15) }), OK('session-started'))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', nextChangeAt: null })
        .plan(DAY, [])
        .ingest(w.lock({ sessionId: 's-manana', iat: mon(14), nbf: tue(8), exp: tue(9) }), OK('session-started'))
        .decide({ locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', nextChangeAt: tue(8) });
    },
  ),
  def(
    'bloqueo-planificado',
    'El docente planifica de 8:00 a 9:20: queda pendiente, aparece en el plan (para armar el horario en iOS) y se aplica solo.',
    (sc) => {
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
  ),
  def(
    'orden-con-iat-adelantado',
    'Una orden sin nbf con iat unos minutos adelante (reloj del docente) empieza en su iat: dura como mucho maxSessionMs.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      return sc
        .ingest(w.lock({ sessionId: 's-1', iat: mon(8, 32), exp: mon(9, 32) }), OK('session-started'))
        .decide({ locked: false, reason: 'SESSION_PENDING', nextChangeAt: mon(8, 32) })
        .at(mon(8, 32))
        .decide({ locked: true, lockedUntil: mon(9, 32) });
    },
  ),
  def(
    'tope-de-sesiones-guardadas',
    'maxActiveSessions cuenta sesiones vigentes y planificadas: con el tope lleno, una orden nueva se rechaza.',
    (sc) => {
      const w = sc.world;
      baseline(sc).at(mon(8, 30)).sync();
      return sc
        .ingest(w.lock({ sessionId: 'p-1', iat: mon(8, 30), nbf: tue(8), exp: tue(9) }), OK('session-started'))
        .ingest(w.lock({ sessionId: 'p-2', iat: mon(8, 30), nbf: tue(9), exp: tue(10) }), OK('session-started'))
        .ingest(w.lock({ sessionId: 's-ya', iat: mon(8, 30), exp: mon(9, 30) }), ERR('POLICY_LIMIT'))
        .decide({ locked: false, reason: 'SESSION_PENDING', nextChangeAt: tue(8) });
    },
    { policy: { maxActiveSessions: 2 } },
  ),
];
