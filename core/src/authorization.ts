// Autorización de los tutores (la "llave 1").
//
// Para cada tutor activo del padrón vale su ÚLTIMA declaración (mayor seq): autorización o revocación.
//  - Si algún tutor activo revocó, no hay bloqueo (la oposición prevalece, CCyC art. 641).
//  - Política "any": basta un tutor; las ventanas autorizadas son la unión.
//  - Política "all" (p. ej. por orden judicial): todos deben autorizar; ventanas = intersección.
// Una autorización firmada con una clave que ya no figura en el padrón se descarta; una revocación
// se mantiene aunque la escuela rote la clave, para que nadie pueda borrar la oposición de un tutor.

import { intersectAll, normalize, unionAll } from './intervals.ts';
import type { DeviceState, Interval, StoredGuardian, StoredStatement } from './types.ts';

export type AuthorizationResult =
  | { readonly ok: true; readonly intervals: readonly Interval[] }
  | { readonly ok: false; readonly reason: 'NO_GUARDIAN_ROSTER' | 'NO_AUTHORIZATION' | 'REVOKED_BY_GUARDIAN' };

function effectiveStatement(state: DeviceState, guardian: StoredGuardian): StoredStatement | null {
  if (!Object.hasOwn(state.statements, guardian.gid)) return null;
  const statement = state.statements[guardian.gid] as StoredStatement;
  if (statement.kind === 'revoke') return statement;
  return statement.kid === guardian.kid ? statement : null;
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
