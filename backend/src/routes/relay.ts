import { Hono } from 'hono';
import { db } from '../db.ts';
import { wsHub } from '../ws.ts';
import { parseJws } from '../../../core/src/jws.ts';
import { DEFAULT_POLICY } from '../../../core/src/policy.ts';

export const relayRouter = new Hono();

// Enviar autorización del tutor
relayRouter.post('/grants', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const token = String(body.token ?? '');

  const parsed = parseJws(token, DEFAULT_POLICY.maxTokenLength);
  if (!parsed.ok || parsed.value.typ !== 'af-grant+jws') {
    return c.json({ ok: false, error: 'Token inválido o tipo no es af-grant+jws' }, 400);
  }

  const p = parsed.value.payload as any;
  const schoolId = String(p.schoolId ?? '');
  const studentId = String(p.studentId ?? '');
  const gid = String(p.gid ?? '');
  const seq = Number(p.seq ?? 0);

  db.saveGuardianStatement(schoolId, studentId, gid, seq, 'grant', token);
  wsHub.broadcastToStudent(schoolId, studentId, token);

  return c.json({ ok: true });
});

// Enviar revocación u oposición del tutor
relayRouter.post('/revocations', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const token = String(body.token ?? '');

  const parsed = parseJws(token, DEFAULT_POLICY.maxTokenLength);
  if (!parsed.ok || parsed.value.typ !== 'af-revoke+jws') {
    return c.json({ ok: false, error: 'Token inválido o tipo no es af-revoke+jws' }, 400);
  }

  const p = parsed.value.payload as any;
  const schoolId = String(p.schoolId ?? '');
  const studentId = String(p.studentId ?? '');
  const gid = String(p.gid ?? '');
  const seq = Number(p.seq ?? 0);

  db.saveGuardianStatement(schoolId, studentId, gid, seq, 'revoke', token);
  wsHub.broadcastToStudent(schoolId, studentId, token);

  return c.json({ ok: true });
});

// Enviar orden de bloqueo o desbloqueo del docente
relayRouter.post('/commands', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const token = String(body.token ?? '');

  const parsed = parseJws(token, DEFAULT_POLICY.maxTokenLength);
  if (!parsed.ok || parsed.value.typ !== 'af-cmd+jws') {
    return c.json({ ok: false, error: 'Token inválido o tipo no es af-cmd+jws' }, 400);
  }

  const p = parsed.value.payload as any;
  const cmdId = String(p.cmdId ?? '');
  const schoolId = String(p.schoolId ?? '');
  const classroomId = String(p.classroomId ?? '');
  const sessionId = String(p.sessionId ?? '');
  const action = p.action === 'unlock' ? 'unlock' : 'lock';
  const iat = Number(p.iat ?? Date.now());
  const exp = p.exp !== undefined ? Number(p.exp) : undefined;

  db.saveCommand(cmdId, schoolId, classroomId, sessionId, action, token, iat, exp);
  wsHub.broadcastToClassroom(schoolId, classroomId, token);

  return c.json({ ok: true });
});
