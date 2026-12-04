import { Hono } from 'hono';
import { parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { personalDataError } from './personal-data.ts';

export function guardiansRouter({ db, hub }: AppContext) {
  const router = new Hono();

  // Registrar o actualizar un tutor del alumno (lo hace la escuela).
  router.post('/schools/:schoolId/students/:studentId/guardians', async (c) => {
    const schoolId = c.req.param('schoolId');
    const studentId = c.req.param('studentId');
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const pii = personalDataError(body);
    if (pii) return c.json({ ok: false, error: pii }, 400);

    const gid = String(body.gid ?? '');
    const status = body.status === 'suspended' ? 'suspended' : 'active';
    if (!ID_RE.test(gid)) return c.json({ ok: false, error: 'gid inválido' }, 400);
    const jwk = parsePublicJwk(body.publicJwk);
    if (!jwk) return c.json({ ok: false, error: 'publicJwk inválida (debe ser EC P-256 válida con x, y)' }, 400);

    try {
      const token = db.setGuardian(schoolId, studentId, gid, jwk, status);
      hub.broadcastToStudent(schoolId, studentId, token);
      return c.json({ ok: true, token });
    } catch (err: any) {
      return c.json({ ok: false, error: err.message }, 400);
    }
  });

  router.get('/schools/:schoolId/students/:studentId/roster', (c) => {
    const token = db.getGuardianRoster(c.req.param('schoolId'), c.req.param('studentId'));
    if (!token) return c.json({ ok: false, error: 'Padrón no encontrado' }, 404);
    return c.json({ ok: true, token });
  });

  return router;
}
