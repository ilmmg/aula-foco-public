import { Hono } from 'hono';
import type { AppContext } from '../context.ts';
import { enrollDevice } from '../auth/device.ts';

export function enrollRouter({ db, hub }: AppContext) {
  const router = new Hono();

  router.post('/enroll', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const outcome = enrollDevice(db, body as Record<string, unknown>);
    if (!outcome.ok) return c.json({ ok: false, error: outcome.error }, outcome.status);
    if (outcome.previousKid) hub.revokeDevice(outcome.previousKid);
    db.appendAudit({
      schoolId: outcome.enrollment.schoolId,
      actorRole: 'device',
      actorId: outcome.enrollment.deviceId,
      action: 'device.enroll',
      targetId: outcome.enrollment.studentId,
      payload: {
        studentId: outcome.enrollment.studentId,
        deviceKid: outcome.enrollment.deviceId,
        previousKid: outcome.previousKid,
      },
    });
    return c.json({ ok: true, enrollment: outcome.enrollment });
  });

  return router;
}
