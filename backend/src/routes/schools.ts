import { Hono } from 'hono';
import { db } from '../db.ts';
import { ID_RE } from '../../../core/src/schema.ts';

export const schoolsRouter = new Hono();

schoolsRouter.get('/schools', (c) => {
  return c.json({ ok: true, schools: db.listSchools() });
});

schoolsRouter.post('/schools', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = String(body.id ?? '');
  const name = String(body.name ?? id);

  if (!ID_RE.test(id)) {
    return c.json({ ok: false, error: 'id de escuela inválido' }, 400);
  }

  const school = db.createSchool(id, name);
  return c.json({ ok: true, school });
});

schoolsRouter.get('/schools/:id', (c) => {
  const id = c.req.param('id');
  const school = db.getSchool(id);
  if (!school) {
    return c.json({ ok: false, error: 'Escuela no encontrada' }, 404);
  }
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
