// Autorización de los tutores (la "llave 1").
//
// Para cada tutor activo del padrón vale su ÚLTIMA declaración (mayor seq): autorización o revocación.
// Se consideran las declaraciones guardadas bajo su gid y también las firmadas con su clave actual
// bajo otro gid (si la escuela le cambia la etiqueta, su oposición no se pierde).
//  - Si algún tutor activo revocó, no hay bloqueo (la oposición prevalece, CCyC art. 641).
//  - Política "any": basta un tutor; las ventanas autorizadas son la unión.
//  - Política "all" (p. ej. por orden judicial): todos deben autorizar; ventanas = intersección.
// Una autorización solo vale si la firmó la clave que hoy figura para ese tutor. Una revocación vale
// aunque la clave haya rotado; solo la levanta la misma clave que la firmó (ver ingest) o quitar al
// tutor del padrón, que es visible y debe notificarse.

import { intersectAll, normalize, unionAll } from './intervals.ts';
import type { DeviceState, Interval, StoredGuardian, StoredStatement } from './types.ts';

export type AuthorizationResult =
  | { readonly ok: true; readonly intervals: readonly Interval[] }
  | { readonly ok: false; readonly reason: 'NO_GUARDIAN_ROSTER' | 'NO_AUTHORIZATION' | 'REVOKED_BY_GUARDIAN' };

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Última declaración que aplica a un tutor: mayor seq; en empate gana la revocación y luego la
 * guardada bajo su propio gid. Una autorización firmada con otra clave no cuenta.
 */
export function effectiveStatement(state: DeviceState, guardian: StoredGuardian): StoredStatement | null {
  let best: { statement: StoredStatement; own: boolean } | null = null;
  const gids = Object.keys(state.statements).sort(compareCodeUnits);
  for (const gid of gids) {
    const statement = state.statements[gid] as StoredStatement;
    const own = gid === guardian.gid;
    if (!own && statement.kid !== guardian.kid) continue;
    if (best === null) {
      best = { statement, own };
      continue;
    }
    const a = statement;
    const b = best.statement;
    const better =
      a.seq > b.seq ||
      (a.seq === b.seq && a.kind === 'revoke' && b.kind === 'grant') ||
      (a.seq === b.seq && a.kind === b.kind && own && !best.own);
    if (better) best = { statement, own };
  }
  if (best === null) return null;
  const chosen = best.statement;
  if (chosen.kind === 'revoke') return chosen;
  return chosen.kid === guardian.kid ? chosen : null;
}

export function authorizedIntervals(state: DeviceState, classroomId: string): AuthorizationResult {
  const roster = state.guardianRoster;
  if (roster === null) return { ok: false, reason: 'NO_GUARDIAN_ROSTER' };
  const active = roster.guardians.filter((g) => g.status === 'active');
  if (active.length === 0) return { ok: false, reason: 'NO_AUTHORIZATION' };

  const statements = active.map((g) => effectiveStatement(state, g));
  if (statements.some((s) => s?.kind === 'revoke')) return { ok: false, reason: 'REVOKED_BY_GUARDIAN' };

  const perGuardian = statements.map((s) => {
    if (s === null || s.kind !== 'grant') return null;
    if (s.classroomIds !== null && !s.classroomIds.includes(classroomId)) return null;
    return normalize(s.windows);
  });

  if (roster.grantPolicy === 'all') {
    if (perGuardian.some((w) => w === null)) return { ok: false, reason: 'NO_AUTHORIZATION' };
    return { ok: true, intervals: intersectAll(perGuardian as Interval[][]) };
  }
  const granted = perGuardian.filter((w): w is Interval[] => w !== null);
  if (granted.length === 0) return { ok: false, reason: 'NO_AUTHORIZATION' };
  return { ok: true, intervals: unionAll(granted) };
}
