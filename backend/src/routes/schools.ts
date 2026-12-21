import { Hono } from 'hono';
import { jwkThumbprint } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { requireInstanceAdmin, type AdminVariables } from '../auth/admin.ts';
import { parseInstitutionalName, readJsonObject } from './json-body.ts';

export function schoolsRouter({ db, adminAuth }: AppContext) {
  const router = new Hono<{ Variables: AdminVariables }>();

  router.get('/schools', (c) => c.json({ ok: true, schools: db.listSchools() }));

  router.post('/schools', requireInstanceAdmin(adminAuth, db), async (c) => {
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const id = body.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) return c.json({ ok: false, error: 'id de escuela inválido' }, 400);
    const name = parseInstitutionalName(body.name, id);
    if (name === null) return c.json({ ok: false, error: 'name de escuela inválido (1 a 120 caracteres)' }, 400);
    const school = db.createSchool(id, name);
    const actor = c.get('admin');
    db.appendAudit({
      schoolId: id,
      actorRole: actor.actorRole,
      actorId: actor.actorId,
      action: 'school.create',
      targetId: id,
      payload: { id, schoolKid: jwkThumbprint(school.schoolKey) },
    });
    return c.json({ ok: true, school });
  });

  // Solo datos públicos: nunca las claves privadas.
  router.get('/schools/:id', (c) => {
    const school = db.getSchool(c.req.param('id'));
    if (!school) return c.json({ ok: false, error: 'Escuela no encontrada' }, 404);
    return c.json({
      ok: true,
      school: {
        id: school.id,
        name: school.name,
        schoolKey: school.schoolKeyRecord.publicJwk,
        timeKey: school.timeKeyRecord.publicJwk,
        schoolKid: school.schoolKeyRecord.kid,
        timeKid: school.timeKeyRecord.kid,
      },
    });
  });

  return router;
}
