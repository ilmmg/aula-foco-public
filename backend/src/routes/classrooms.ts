import { Hono } from 'hono';
import { parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { requireOperator, type OperatorVariables } from '../auth/operators.ts';
import { personalDataError } from './personal-data.ts';

export function classroomsRouter({ db, hub }: AppContext) {
  const router = new Hono<{ Variables: OperatorVariables }>();

  router.get('/schools/:schoolId/classrooms', (c) => c.json({ ok: true, classrooms: db.listClassrooms(c.req.param('schoolId')) }));

  router.post('/schools/:schoolId/classrooms', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const classroomId = String(body.classroomId ?? '');
    const name = String(body.name ?? classroomId);
    if (!ID_RE.test(classroomId)) return c.json({ ok: false, error: 'classroomId inválido' }, 400);
    try {
      return c.json({ ok: true, token: db.createClassroom(c.req.param('schoolId'), classroomId, name) });
    } catch (err: any) {
      return c.json({ ok: false, error: err.message }, 400);
    }
  });

  router.post('/schools/:schoolId/classrooms/:classroomId/teachers', async (c) => {
    const schoolId = c.req.param('schoolId');
    const classroomId = c.req.param('classroomId');
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const pii = personalDataError(body);
    if (pii) return c.json({ ok: false, error: pii }, 400);
    const tid = String(body.tid ?? '');
    if (!ID_RE.test(tid)) return c.json({ ok: false, error: 'tid inválido' }, 400);
    const jwk = parsePublicJwk(body.publicJwk);
    if (!jwk) return c.json({ ok: false, error: 'publicJwk inválida' }, 400);
    try {
      const token = db.addClassroomTeacher(schoolId, classroomId, tid, jwk);
      hub.broadcastToClassroom(schoolId, classroomId, token);
      return c.json({ ok: true, token });
    } catch (err: any) {
      return c.json({ ok: false, error: err.message }, 400);
    }
  });

  router.post('/schools/:schoolId/classrooms/:classroomId/students', async (c) => {
    const schoolId = c.req.param('schoolId');
    const classroomId = c.req.param('classroomId');
    const body = await c.req.json().catch(() => ({}));
    const studentId = String(body.studentId ?? '');
    if (!ID_RE.test(studentId)) return c.json({ ok: false, error: 'studentId inválido' }, 400);
    try {
      const token = db.addClassroomStudent(schoolId, classroomId, studentId);
      hub.broadcastToClassroom(schoolId, classroomId, token);
      return c.json({ ok: true, token });
    } catch (err: any) {
      return c.json({ ok: false, error: err.message }, 400);
    }
  });

  router.get('/schools/:schoolId/classrooms/:classroomId/roster', (c) => {
    const token = db.getClassroomRoster(c.req.param('schoolId'), c.req.param('classroomId'));
    if (!token) return c.json({ ok: false, error: 'Padrón de aula no encontrado' }, 404);
    return c.json({ ok: true, token });
  });

  // Estado de los teléfonos del aula: solo para un docente de esa aula.
  router.get('/schools/:schoolId/classrooms/:classroomId/status', requireOperator(db, 'teacher'), (c) => {
    const schoolId = c.req.param('schoolId');
    const classroomId = c.req.param('classroomId');
    const op = c.get('operator');
    if (op.schoolId !== schoolId || op.scopeId !== classroomId) {
      return c.json({ ok: false, error: 'La sesión no corresponde a esta aula' }, 403);
    }
    return c.json({ ok: true, acks: db.getClassroomAcks(schoolId, classroomId) });
  });

  return router;
}
