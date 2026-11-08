import { Hono } from 'hono';
import { db } from '../db.ts';
import { wsHub } from '../ws.ts';
import { parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';

export const classroomsRouter = new Hono();

// Listar aulas de una escuela
classroomsRouter.get('/schools/:schoolId/classrooms', (c) => {
  const schoolId = c.req.param('schoolId');
  return c.json({ ok: true, classrooms: db.listClassrooms(schoolId) });
});

// Crear aula
classroomsRouter.post('/schools/:schoolId/classrooms', async (c) => {
  const schoolId = c.req.param('schoolId');
  const body = await c.req.json().catch(() => ({}));
  const classroomId = String(body.classroomId ?? '');
  const name = String(body.name ?? classroomId);

  if (!ID_RE.test(classroomId)) {
    return c.json({ ok: false, error: 'classroomId inválido' }, 400);
  }

  try {
    const token = db.createClassroom(schoolId, classroomId, name);
    return c.json({ ok: true, token });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 400);
  }
});

// Agregar docente al aula
classroomsRouter.post('/schools/:schoolId/classrooms/:classroomId/teachers', async (c) => {
  const schoolId = c.req.param('schoolId');
  const classroomId = c.req.param('classroomId');
  const body = await c.req.json().catch(() => ({}));

  const tid = String(body.tid ?? '');
  const name = String(body.name ?? tid);

  if (!ID_RE.test(tid)) {
    return c.json({ ok: false, error: 'tid inválido' }, 400);
  }

  const jwk = parsePublicJwk(body.publicJwk);
  if (!jwk) {
    return c.json({ ok: false, error: 'publicJwk inválida' }, 400);
  }

  try {
    const token = db.addClassroomTeacher(schoolId, classroomId, tid, name, jwk);
    wsHub.broadcastToClassroom(schoolId, classroomId, token);
    return c.json({ ok: true, token });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 400);
  }
});

// Agregar alumno al aula
classroomsRouter.post('/schools/:schoolId/classrooms/:classroomId/students', async (c) => {
  const schoolId = c.req.param('schoolId');
  const classroomId = c.req.param('classroomId');
  const body = await c.req.json().catch(() => ({}));

  const studentId = String(body.studentId ?? '');

  if (!ID_RE.test(studentId)) {
    return c.json({ ok: false, error: 'studentId inválido' }, 400);
  }

  try {
    const token = db.addClassroomStudent(schoolId, classroomId, studentId);
    wsHub.broadcastToClassroom(schoolId, classroomId, token);
    return c.json({ ok: true, token });
  } catch (err: any) {
    return c.json({ ok: false, error: err.message }, 400);
  }
});

// Obtener el padrón de aula firmado
classroomsRouter.get('/schools/:schoolId/classrooms/:classroomId/roster', (c) => {
  const schoolId = c.req.param('schoolId');
  const classroomId = c.req.param('classroomId');

  const token = db.getClassroomRoster(schoolId, classroomId);
  if (!token) {
    return c.json({ ok: false, error: 'Padrón de aula no encontrado' }, 404);
  }
  return c.json({ ok: true, token });
});

// Consultar estado de los alumnos del aula (para la vista del docente)
classroomsRouter.get('/schools/:schoolId/classrooms/:classroomId/status', (c) => {
  const schoolId = c.req.param('schoolId');
  const classroomId = c.req.param('classroomId');

  const acks = db.getClassroomAcks(schoolId, classroomId);
  return c.json({ ok: true, acks });
});
