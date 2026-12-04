import { Hono } from 'hono';
import type { AppContext } from '../context.ts';
import { login } from '../auth/operators.ts';

export function authRouter({ db, challenges }: AppContext) {
  const router = new Hono();

  router.post('/auth/challenge', (c) => c.json({ ok: true, ...challenges.issue() }));

  router.post('/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return c.json({ ok: false, error: 'Body JSON requerido' }, 400);
    const outcome = login(db, challenges, body as Record<string, unknown>);
    if (!outcome.ok) return c.json({ ok: false, error: outcome.error }, outcome.status);
    return c.json({ ok: true, token: outcome.token, expiresAt: outcome.expiresAt });
  });

  return router;
}
