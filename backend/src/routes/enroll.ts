import { Hono } from 'hono';
import { db } from '../db.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { Enrollment } from '../../../core/src/types.ts';

export const enrollRouter = new Hono();

enrollRouter.post('/enroll', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const schoolId = String(body.schoolId ?? 'escuela-demo');
  const studentId = String(body.studentId ?? '');
  const name = String(body.name ?? studentId);
  const deviceId = String(body.deviceId ?? '');

  if (!ID_RE.test(schoolId) || !ID_RE.test(studentId) || !ID_RE.test(deviceId)) {
    return c.json({ ok: false, error: 'IDs inválidos: deben ser alfanuméricos de 1 a 64 caracteres' }, 400);
  }

  const school = db.getSchool(schoolId);
  if (!school) {
    return c.json({ ok: false, error: `Escuela no encontrada: ${schoolId}` }, 404);
  }

  db.createStudent(schoolId, studentId, name, deviceId);

  const enrollment: Enrollment = {
    deviceId,
    studentId,
    schoolId,
    schoolKey: school.schoolKeyRecord.publicJwk,
    timeKey: school.timeKeyRecord.publicJwk,
  };

  return c.json({
    ok: true,
    enrollment,
    // JSON serializado listo para código QR
    qrData: JSON.stringify(enrollment),
  });
});
