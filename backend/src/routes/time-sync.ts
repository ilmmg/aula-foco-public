import { Hono } from 'hono';
import { db } from '../db.ts';
import { signTimeAttestation } from '../keys.ts';
import { NONCE_RE } from '../../../core/src/schema.ts';

export const timeSyncRouter = new Hono();

timeSyncRouter.post('/time-sync', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const schoolId = String(body.schoolId ?? 'escuela-demo');
  const nonce = body.nonce !== undefined ? String(body.nonce) : undefined;

  if (nonce && !NONCE_RE.test(nonce)) {
    return c.json({ ok: false, error: 'Nonce inválido (16-128 caracteres alfanuméricos)' }, 400);
  }

  const school = db.getSchool(schoolId);
  if (!school) {
    return c.json({ ok: false, error: `Escuela no encontrada: ${schoolId}` }, 404);
  }

  const now = Date.now();
  const token = signTimeAttestation(school.timeKeyRecord, now, nonce);

  return c.json({
    ok: true,
    token,
    t: now,
  });
});
