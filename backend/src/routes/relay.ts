// Relay de mensajes firmados. El servidor transporta, el teléfono decide; aun así el relay verifica
// cada token antes de guardarlo y reenviarlo, para que nadie use el servidor para inundar teléfonos:
//   - la sesión del tutor o docente coincide con el emisor del token;
//   - el payload cumple el esquema del núcleo;
//   - la firma corresponde a la clave registrada de ese tutor o docente.

import { Hono } from 'hono';
import { jwkThumbprint, publicKeyObject } from '../../../core/src/jwk.ts';
import { parseJws, verifySignature, type ParsedJws } from '../../../core/src/jws.ts';
import { DEFAULT_POLICY } from '../../../core/src/policy.ts';
import { parseCommand, parseGrant, parseRevoke } from '../../../core/src/schema.ts';
import type { EcPublicJwk, MessageType } from '../../../core/src/types.ts';
import type { AppContext } from '../context.ts';
import { operatorKey, requireOperator, type OperatorVariables } from '../auth/operators.ts';
import { rateLimit } from '../middleware/rate-limit.ts';

function parseToken(raw: unknown, typ: MessageType): ParsedJws | null {
  const parsed = parseJws(raw, DEFAULT_POLICY.maxTokenLength);
  return parsed.ok && parsed.value.typ === typ ? parsed.value : null;
}

function signedBy(parsed: ParsedJws, jwk: EcPublicJwk | null): boolean {
  if (!jwk || parsed.kid !== jwkThumbprint(jwk)) return false;
  const key = publicKeyObject(jwk);
  return key !== null && verifySignature(parsed, key);
}

export function relayRouter({ db, hub }: AppContext) {
  const router = new Hono<{ Variables: OperatorVariables }>();
  const perOperator = rateLimit('operator', { capacity: 30, refillPerSecond: 0.5 }, operatorKey);

  for (const kind of ['grant', 'revoke'] as const) {
    const path = kind === 'grant' ? '/grants' : '/revocations';
    const typ: MessageType = kind === 'grant' ? 'af-grant+jws' : 'af-revoke+jws';
    router.post(path, requireOperator(db, 'guardian'), perOperator, async (c) => {
      const body = await c.req.json().catch(() => ({}));
      const parsed = parseToken(body.token, typ);
      if (!parsed) return c.json({ ok: false, error: `Token inválido o tipo distinto de ${typ}` }, 400);
      const schema = kind === 'grant' ? parseGrant(parsed.payload) : parseRevoke(parsed.payload);
      if (!schema.ok) return c.json({ ok: false, error: `Payload inválido: ${schema.detail}` }, 400);
      const p = schema.value;
      const op = c.get('operator');
      if (p.schoolId !== op.schoolId || p.studentId !== op.scopeId || p.gid !== op.subjectId) {
        return c.json({ ok: false, error: 'El token no corresponde al tutor de la sesión' }, 403);
      }
      if (!signedBy(parsed, db.getGuardianKey(p.schoolId, p.studentId, p.gid))) {
        return c.json({ ok: false, error: 'Firma inválida para la clave registrada del tutor' }, 403);
      }
      db.saveGuardianStatement(p.schoolId, p.studentId, p.gid, p.seq, kind, body.token);
      hub.broadcastToStudent(p.schoolId, p.studentId, body.token);
      return c.json({ ok: true });
    });
  }

  router.post('/commands', requireOperator(db, 'teacher'), perOperator, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = parseToken(body.token, 'af-cmd+jws');
    if (!parsed) return c.json({ ok: false, error: 'Token inválido o tipo distinto de af-cmd+jws' }, 400);
    const schema = parseCommand(parsed.payload);
    if (!schema.ok) return c.json({ ok: false, error: `Payload inválido: ${schema.detail}` }, 400);
    const p = schema.value;
    const op = c.get('operator');
    if (p.schoolId !== op.schoolId || p.classroomId !== op.scopeId || p.tid !== op.subjectId) {
      return c.json({ ok: false, error: 'El token no corresponde al docente de la sesión' }, 403);
    }
    if (!signedBy(parsed, db.getTeacherKey(p.schoolId, p.classroomId, p.tid))) {
      return c.json({ ok: false, error: 'Firma inválida para la clave registrada del docente' }, 403);
    }
    db.saveCommand(p.cmdId, p.schoolId, p.classroomId, p.sessionId, p.action, body.token, p.iat, p.action === 'lock' ? p.exp : undefined);
    hub.broadcastToClassroom(p.schoolId, p.classroomId, body.token);
    return c.json({ ok: true });
  });

  return router;
}
