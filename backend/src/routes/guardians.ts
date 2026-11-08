import { Hono } from 'hono';
import { db } from '../db.ts';
import { wsHub } from '../ws.ts';
import { parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';

export const guardiansRouter = new Hono();

// Registrar o actualizar tutor para un alumno
guardiansRouter.post('/schools/:schoolId/students/:studentId/guardians', async (c) => {
  const schoolId = c.req.param('schoolId');
  const studentId = c.req.param('studentId');
  const body = await c.req.json().catch(() => ({}));

  const gid = String(body.gid ?? '');
  const name = String(body.name ?? gid);
  const status = body.status === 'suspended' ? 'suspended' : 'active';

  if (!ID_RE.test(gid)) {
    return c.json({ ok: false, error: 'gid inválido' }, 400);
  }

  const jwk = parsePublicJwk(body.publicJwk);
  if (!jwk) {
    return c.json({ ok: false, error: 'publicJwk inválida (debe ser EC P-256 válida con x, y)' }, 400);
  }

  try {
    const signedToken = db.setGuardian(schoolId, studentId, gid, name, jwk, status);
    // Notifica de inmediato al alumno por WebSocket si está conectado
    wsHub.broadcastToStudent(schoolId, studentId, signedToken);

    return c.json({
      ok: true,
      token: signedToken,
    });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 400);
  }
});

// Obtener el padrón de tutores firmado más reciente
guardiansRouter.get('/schools/:schoolId/students/:studentId/roster', (c) => {
  const schoolId = c.req.param('schoolId');
  const studentId = c.req.param('studentId');

  const token = db.getGuardianRoster(schoolId, studentId);
  if (!token) {
    return c.json({ ok: false, error: 'Padrón no encontrado' }, 404);
  }
  return c.json({ ok: true, token });
});
