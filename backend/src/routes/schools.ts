import { Hono } from 'hono';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { parseInstitutionalName, readJsonObject } from './json-body.ts';

export function schoolsRouter({ db }: AppContext) {
  const router = new Hono();

  router.get('/schools', (c) => c.json({ ok: true, schools: db.listSchools() }));

  router.post('/schools', async (c) => {
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const id = body.id;
    if (typeof id !== 'string' || !ID_RE.test(id)) return c.json({ ok: false, error: 'id de escuela inválido' }, 400);
    const name = parseInstitutionalName(body.name, id);
    if (name === null) return c.json({ ok: false, error: 'name de escuela inválido (1 a 120 caracteres)' }, 400);
    return c.json({ ok: true, school: db.createSchool(id, name) });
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
