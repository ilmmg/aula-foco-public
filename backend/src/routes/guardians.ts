import { Hono } from 'hono';
import { jwkThumbprint, parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { ConflictError, NotFoundError } from '../db.ts';
import { requireSchoolAdmin, type AdminVariables } from '../auth/admin.ts';
import { readJsonObject } from './json-body.ts';
import { personalDataError } from './personal-data.ts';

export function guardiansRouter({ db, hub, adminAuth }: AppContext) {
  const router = new Hono<{ Variables: AdminVariables }>();

  // Registrar o actualizar un tutor del alumno (lo hace la escuela).
  router.post('/schools/:schoolId/students/:studentId/guardians', requireSchoolAdmin(db, adminAuth), async (c) => {
    const schoolId = c.req.param('schoolId');
    const studentId = c.req.param('studentId');
    if (!ID_RE.test(schoolId) || !ID_RE.test(studentId)) return c.json({ ok: false, error: 'schoolId o studentId inválido' }, 400);
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const pii = personalDataError(body);
    if (pii) return c.json({ ok: false, error: pii }, 400);

    const gid = body.gid;
    if (typeof gid !== 'string' || !ID_RE.test(gid)) return c.json({ ok: false, error: 'gid inválido' }, 400);
    const rawStatus = body.status;
    if (rawStatus !== undefined && rawStatus !== 'active' && rawStatus !== 'suspended') {
      return c.json({ ok: false, error: "status inválido (debe ser 'active' o 'suspended')" }, 400);
    }
    const status = rawStatus ?? 'active';
    const jwk = parsePublicJwk(body.publicJwk);
    if (!jwk) return c.json({ ok: false, error: 'publicJwk inválida (debe ser EC P-256 válida con x, y)' }, 400);

    try {
      const token = db.setGuardian(schoolId, studentId, gid, jwk, status);
      const actor = c.get('admin');
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'guardian.set',
        targetId: gid,
        payload: { studentId, gid, status, kid: jwkThumbprint(jwk) },
      });
      hub.broadcastToStudent(schoolId, studentId, token);
      return c.json({ ok: true, token });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      if (err instanceof ConflictError) return c.json({ ok: false, error: err.message }, 409);
      throw err;
    }
  });

  router.get('/schools/:schoolId/students/:studentId/roster', (c) => {
    const token = db.getGuardianRoster(c.req.param('schoolId'), c.req.param('studentId'));
    if (!token) return c.json({ ok: false, error: 'Padrón no encontrado' }, 404);
    return c.json({ ok: true, token });
  });

  return router;
}
