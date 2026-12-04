import { Hono } from 'hono';
import { signTimeAttestation } from '../keys.ts';
import { ID_RE, NONCE_RE } from '../../../core/src/schema.ts';
import type { AppContext } from '../context.ts';

export function timeSyncRouter({ db }: AppContext) {
  const router = new Hono();

  router.post('/time-sync', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const schoolId = String(body.schoolId ?? '');
    const nonce = body.nonce !== undefined ? String(body.nonce) : undefined;
    if (!ID_RE.test(schoolId)) return c.json({ ok: false, error: 'schoolId requerido' }, 400);
    if (nonce !== undefined && !NONCE_RE.test(nonce)) {
      return c.json({ ok: false, error: 'Nonce inválido (16-128 caracteres alfanuméricos)' }, 400);
    }
    const school = db.getSchool(schoolId);
    if (!school) return c.json({ ok: false, error: `Escuela no encontrada: ${schoolId}` }, 404);
    const now = Date.now();
    return c.json({ ok: true, token: signTimeAttestation(school.timeKeyRecord, now, nonce), t: now });
  });

  return router;
}
