import { Hono } from 'hono';
import { ID_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';
import { NotFoundError } from '../db.ts';
import { requireSchoolAdmin, type AdminVariables } from '../auth/admin.ts';
import { readJsonObject } from './json-body.ts';
import { personalDataError } from './personal-data.ts';

const INTERNAL_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._\/-]{0,63}$/u;

export function studentsRouter({ db, adminAuth }: AppContext) {
  const router = new Hono<{ Variables: AdminVariables }>();
  const schoolAdmin = requireSchoolAdmin(db, adminAuth);

  router.get('/schools/:schoolId/students', (c) => c.json({ ok: true, students: db.listStudents(c.req.param('schoolId')) }));

  // Alta de alumno: recibe el ID interno de la escuela (legajo, número de lista) y devuelve el
  // seudónimo. El ID interno se usa para calcularlo y se descarta.
  router.post('/schools/:schoolId/students', schoolAdmin, async (c) => {
    const schoolId = c.req.param('schoolId');
    if (!ID_RE.test(schoolId)) return c.json({ ok: false, error: 'schoolId inválido' }, 400);
    const body = await readJsonObject(c);
    if (!body) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const pii = personalDataError(body);
    if (pii) return c.json({ ok: false, error: pii }, 400);
    const internalId = body.internalId;
    if (typeof internalId !== 'string' || !INTERNAL_ID_RE.test(internalId.trim())) {
      return c.json({ ok: false, error: 'internalId inválido (1 a 64 caracteres)' }, 400);
    }
    try {
      const student = db.createStudent(schoolId, internalId.trim());
      const actor = c.get('admin');
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'student.create',
        targetId: student.studentId,
        payload: { studentId: student.studentId },
      });
      return c.json({ ok: true, studentId: student.studentId, deviceEnrolled: student.deviceKid !== null });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      throw err;
    }
  });

  // Ticket de un solo uso para el QR presencial de enrolamiento (o re-enrolamiento).
  router.post('/schools/:schoolId/students/:studentId/enrollment-tickets', schoolAdmin, (c) => {
    const schoolId = c.req.param('schoolId');
    const studentId = c.req.param('studentId');
    if (!ID_RE.test(schoolId) || !ID_RE.test(studentId)) return c.json({ ok: false, error: 'schoolId o studentId inválido' }, 400);
    try {
      const { ticket, expiresAt } = db.issueEnrollmentTicket(schoolId, studentId);
      const actor = c.get('admin');
      db.appendAudit({
        schoolId,
        actorRole: actor.actorRole,
        actorId: actor.actorId,
        action: 'enrollment_ticket.issue',
        targetId: studentId,
        payload: { studentId, expiresAt },
      });
      return c.json({ ok: true, ticket, expiresAt, qrData: JSON.stringify({ v: 1, schoolId, studentId, ticket }) });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ ok: false, error: err.message }, 404);
      throw err;
    }
  });

  return router;
}
