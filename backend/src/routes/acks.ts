import { Hono } from 'hono';
import { db } from '../db.ts';

export const acksRouter = new Hono();

// Dispositivo del alumno envía acuse de estado de bloqueo
acksRouter.post('/acks', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const deviceId = String(body.deviceId ?? '');
  const studentId = String(body.studentId ?? '');
  const locked = Boolean(body.locked);
  const reason = String(body.reason ?? 'UNKNOWN');
  const lockedUntil = body.lockedUntil ? Number(body.lockedUntil) : null;
  const quality = String(body.quality ?? 'none');

  if (!deviceId || !studentId) {
    return c.json({ ok: false, error: 'deviceId y studentId requeridos' }, 400);
  }

  db.saveAck(deviceId, studentId, locked, reason, lockedUntil, quality);
  return c.json({ ok: true });
});
