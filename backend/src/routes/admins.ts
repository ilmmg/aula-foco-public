import { Hono } from 'hono';
import { jwkThumbprint, parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { ConflictError, NotFoundError } from '../db.ts';
import { requireSchoolAdmin, type AdminVariables } from '../auth/admin.ts';
import { readJsonObject } from './json-body.ts';
import { personalDataError } from './personal-data.ts';

export function adminsRouter({ db, adminAuth }: AppContext) {
  const router = new Hono<{ Variables: AdminVariables }>();
  const schoolAdmin = requireSchoolAdmin(db, adminAuth);

  router.get('/schools/:schoolId/admins', schoolAdmin, (c) => {
    const schoolId = c.req.param('schoolId');
    if (!ID_RE.test(schoolId)) return c.json({ ok: false, error: 'schoolId inválido' }, 400);
    return c.json({ ok: true, admins: db.listSchoolAdmins(schoolId) });
  });

  router.post('/schools/:schoolId/admins', schoolAdmin, async (c) => {
    const schoolId = c.req.param('schoolId');
    if (!ID_RE.test(schoolId)) return c.json({ ok: false, error: 'schoolId inválido' }, 400);
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const pii = personalDataError(body);
    if (pii) return c.json({ ok: false, error: pii }, 400);

    const adminId = body.adminId;
    if (typeof adminId !== 'string' || !ID_RE.test(adminId)) return c.json({ ok: false, error: 'adminId inválido' }, 400);
    const rawStatus = body.status;
    if (rawStatus !== undefined && rawStatus !== 'active' && rawStatus !== 'suspended') {
      return c.json({ ok: false, error: "status inválido (debe ser 'active' o 'suspended')" }, 400);
    }
    const status = rawStatus ?? 'active';
    const jwk = parsePublicJwk(body.publicJwk);
    if (!jwk) return c.json({ ok: false, error: 'publicJwk inválida (debe ser EC P-256 válida con x, y)' }, 400);

    try {
      db.setSchoolAdmin(schoolId, adminId, jwk, status);
      const actor = c.get('admin');
      const kid = jwkThumbprint(jwk);
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'admin.register',
        targetId: adminId,
        payload: { adminId, status, kid },
      });
      return c.json({ ok: true, admin: { adminId, status, kid } });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      if (err instanceof ConflictError) return c.json({ ok: false, error: err.message }, 409);
      throw err;
    }
  });

  router.get('/schools/:schoolId/audit', schoolAdmin, (c) => {
    const schoolId = c.req.param('schoolId');
    if (!ID_RE.test(schoolId)) return c.json({ ok: false, error: 'schoolId inválido' }, 400);
    const rawLimit = c.req.query('limit');
    const parsedLimit = rawLimit === undefined ? 100 : Number(rawLimit);
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 100;
    return c.json({ ok: true, chain: db.verifyAuditChain(), entries: db.listAudit(schoolId, limit) });
  });

  return router;
}
