// Resumen normativo del estado persistido. Los vectores de conformidad guardan, en cada paso, el
// SHA-256 de su forma canónica: un puerto Swift/Kotlin conforme debe llegar al mismo valor, lo que
// obliga a que el reloj, los padrones, las declaraciones, las sesiones y el registro de finalizadas
// evolucionen igual que en la referencia (no solo la decisión final).

import { createHash } from 'node:crypto';
import { canonicalize, type Json } from './canonical-json.ts';
import type { DeviceState, StoredSession, StoredStatement } from './types.ts';

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function stateDigest(state: DeviceState): Json {
  const c = state.clock;
  const roster = state.guardianRoster;
  return {
    clock: {
      bootId: c.bootId,
      lo: c.lo === null ? null : { t: c.lo.t, mono: c.lo.mono, source: c.lo.source },
      hi: c.hi === null ? null : { t: c.hi.t, mono: c.hi.mono },
      wallRef: c.wallRef === null ? null : { wall: c.wallRef.wall, mono: c.wallRef.mono },
      wallStatus: c.wallStatus,
      wallVerifiedBootId: c.wallVerifiedBootId,
      lastSeen:
        c.lastSeen === null
          ? null
          : { bootId: c.lastSeen.bootId, mono: c.lastSeen.mono, wall: c.lastSeen.wall, lo: c.lastSeen.lo },
      pendingSync:
        c.pendingSync === null
          ? null
          : { nonce: c.pendingSync.nonce, bootId: c.pendingSync.bootId, mono: c.pendingSync.mono },
    },
    guardianRoster:
      roster === null
        ? null
        : {
            version: roster.version,
            grantPolicy: roster.grantPolicy,
            guardians: roster.guardians.map((g) => ({ gid: g.gid, kid: g.kid, status: g.status })),
          },
    classrooms: Object.keys(state.classrooms)
      .sort(compareCodeUnits)
      .map((id) => {
        const room = state.classrooms[id] as DeviceState['classrooms'][string];
        return {
          classroomId: id,
          version: room.version,
          member: room.member,
          teachers: room.teachers.map((t) => ({ tid: t.tid, kid: t.kid })),
        };
      }),
    statements: Object.keys(state.statements)
      .sort(compareCodeUnits)
      .map((gid): Json => {
        const s = state.statements[gid] as StoredStatement;
        return s.kind === 'revoke'
          ? { gid, kind: s.kind, seq: s.seq, kid: s.kid }
          : {
              gid,
              kind: s.kind,
              seq: s.seq,
              kid: s.kid,
              validFrom: s.validFrom,
              validUntil: s.validUntil,
              windows: s.windows.map(([a, b]) => [a, b]),
              classroomIds: s.classroomIds === null ? null : [...s.classroomIds],
            };
      }),
    sessions: Object.keys(state.sessions)
      .sort(compareCodeUnits)
      .map((key) => {
        const s = state.sessions[key] as StoredSession;
        return { classroomId: s.classroomId, sessionId: s.sessionId, tid: s.tid, iat: s.iat, nbf: s.nbf, exp: s.exp };
      }),
    ended: state.ended.map((e) => ({
      classroomId: e.classroomId,
      sessionId: e.sessionId,
      kind: e.kind,
      keepUntil: e.keepUntil,
    })),
  };
}

/** SHA-256 (base64url) del resumen en JSON canónico. */
export function stateDigestHash(state: DeviceState): string {
  return createHash('sha256').update(canonicalize(stateDigest(state)), 'utf8').digest('base64url');
}
