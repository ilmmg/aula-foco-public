import { Hono } from 'hono';
import { jwkThumbprint, parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { ConflictError, NotFoundError } from '../db.ts';
import { requireOperator, type OperatorVariables } from '../auth/operators.ts';
import { requireSchoolAdmin, type AdminVariables } from '../auth/admin.ts';
import { evaluateClassroomHeartbeat, NO_SIGNAL_MS } from '../heartbeat.ts';
import { parseInstitutionalName, readJsonObject } from './json-body.ts';
import { personalDataError } from './personal-data.ts';

export function classroomsRouter({ db, hub, adminAuth }: AppContext) {
  const router = new Hono<{ Variables: OperatorVariables & AdminVariables }>();
  const schoolAdmin = requireSchoolAdmin(db, adminAuth);

  router.get('/schools/:schoolId/classrooms', (c) => c.json({ ok: true, classrooms: db.listClassrooms(c.req.param('schoolId')) }));

  router.post('/schools/:schoolId/classrooms', schoolAdmin, async (c) => {
    const schoolId = c.req.param('schoolId');
    if (!ID_RE.test(schoolId)) return c.json({ ok: false, error: 'schoolId inválido' }, 400);
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const classroomId = body.classroomId;
    if (typeof classroomId !== 'string' || !ID_RE.test(classroomId)) return c.json({ ok: false, error: 'classroomId inválido' }, 400);
    const name = parseInstitutionalName(body.name, classroomId);
    if (name === null) return c.json({ ok: false, error: 'name de aula inválido (1 a 120 caracteres)' }, 400);
    try {
      const token = db.createClassroom(schoolId, classroomId, name);
      const actor = c.get('admin');
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'classroom.create',
        targetId: classroomId,
        payload: { classroomId },
      });
      return c.json({ ok: true, token });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      throw err;
    }
  });

  router.post('/schools/:schoolId/classrooms/:classroomId/teachers', schoolAdmin, async (c) => {
    const schoolId = c.req.param('schoolId');
    const classroomId = c.req.param('classroomId');
    if (!ID_RE.test(schoolId) || !ID_RE.test(classroomId)) return c.json({ ok: false, error: 'schoolId o classroomId inválido' }, 400);
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const pii = personalDataError(body);
    if (pii) return c.json({ ok: false, error: pii }, 400);
    const tid = body.tid;
    if (typeof tid !== 'string' || !ID_RE.test(tid)) return c.json({ ok: false, error: 'tid inválido' }, 400);
    const jwk = parsePublicJwk(body.publicJwk);
    if (!jwk) return c.json({ ok: false, error: 'publicJwk inválida' }, 400);
    try {
      const token = db.addClassroomTeacher(schoolId, classroomId, tid, jwk);
      const actor = c.get('admin');
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'classroom.teacher.add',
        targetId: tid,
        payload: { classroomId, tid, kid: jwkThumbprint(jwk) },
      });
      hub.broadcastToClassroom(schoolId, classroomId, token);
      return c.json({ ok: true, token });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      if (err instanceof ConflictError) return c.json({ ok: false, error: err.message }, 409);
      throw err;
    }
  });

  router.post('/schools/:schoolId/classrooms/:classroomId/students', schoolAdmin, async (c) => {
    const schoolId = c.req.param('schoolId');
    const classroomId = c.req.param('classroomId');
    if (!ID_RE.test(schoolId) || !ID_RE.test(classroomId)) return c.json({ ok: false, error: 'schoolId o classroomId inválido' }, 400);
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const studentId = body.studentId;
    if (typeof studentId !== 'string' || !ID_RE.test(studentId)) return c.json({ ok: false, error: 'studentId inválido' }, 400);
    try {
      const token = db.addClassroomStudent(schoolId, classroomId, studentId);
      const actor = c.get('admin');
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'classroom.student.add',
        targetId: studentId,
        payload: { classroomId, studentId },
      });
      hub.broadcastToClassroom(schoolId, classroomId, token);
      return c.json({ ok: true, token });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      if (err instanceof ConflictError) return c.json({ ok: false, error: err.message }, 409);
      throw err;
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
    const sessionActive = db.hasActiveLockSession(schoolId, classroomId);
    const acks = evaluateClassroomHeartbeat(
      db.getClassroomAcks(schoolId, classroomId),
      (studentId) => hub.getStudentPresence(schoolId, studentId),
      { sessionActive },
    );
    return c.json({ ok: true, sessionActive, noSignalThresholdMs: NO_SIGNAL_MS, acks });
  });

  return router;
}
