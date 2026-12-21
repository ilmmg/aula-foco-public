// Autenticación y RBAC para administración de instancia y de escuela.
// - masterToken (AF_ADMIN_TOKEN): administra toda la instancia (crear escuelas, registrar admins).
// - school_admin (sesión ES256 role='admin'): administra únicamente su propia escuela.
// - dev_open: solo cuando adminAuth.required es false (modo --dev sin AF_ADMIN_TOKEN).

import type { MiddlewareHandler } from 'hono';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Database } from '../db.ts';

export interface AdminAuthConfig {
  readonly required: boolean;
  readonly masterToken?: string;
}

export interface AdminActor {
  readonly kind: 'master' | 'school_admin' | 'dev_open';
  readonly actorRole: string;
  readonly actorId: string;
  readonly schoolId: string | null;
}

export type AdminVariables = { admin: AdminActor };

const OPERATOR_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const MASTER_ACTOR: AdminActor = { kind: 'master', actorRole: 'master', actorId: 'master', schoolId: null };
const DEV_OPEN_ACTOR: AdminActor = { kind: 'dev_open', actorRole: 'dev_open', actorId: 'dev_open', schoolId: null };

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer (\S+)$/.exec(header.trim());
  return match ? (match[1] as string) : null;
}

function matchesMaster(token: string | null, masterToken: string | undefined): boolean {
  if (!token || !masterToken) return false;
  return timingSafeEqual(sha256(token), sha256(masterToken));
}

/** Exige el token maestro de instancia (o modo dev abierto si cfg.required es false). */
export function requireInstanceAdmin(cfg: AdminAuthConfig, db?: Database): MiddlewareHandler<{ Variables: AdminVariables }> {
  return async (c, next) => {
    const token = extractBearer(c.req.header('Authorization'));
    if (matchesMaster(token, cfg.masterToken)) {
      c.set('admin', MASTER_ACTOR);
      await next();
      return;
    }
    if (!cfg.required) {
      c.set('admin', DEV_OPEN_ACTOR);
      await next();
      return;
    }
    if (db && token && OPERATOR_TOKEN_RE.test(token) && db.getOperatorSession(token)) {
      return c.json({ ok: false, error: 'Solo el administrador de instancia puede ejecutar esta operación' }, 403);
    }
    return c.json({ ok: false, error: 'Autenticación de administración requerida' }, 401);
  };
}

/** Exige masterToken o una sesión activa role='admin' perteneciente a la escuela indicada. */
export function requireSchoolAdmin(
  db: Database,
  cfg: AdminAuthConfig,
  schoolIdParam = 'schoolId',
): MiddlewareHandler<{ Variables: AdminVariables }> {
  return async (c, next) => {
    const token = extractBearer(c.req.header('Authorization'));
    if (matchesMaster(token, cfg.masterToken)) {
      c.set('admin', MASTER_ACTOR);
      await next();
      return;
    }
    if (token && OPERATOR_TOKEN_RE.test(token)) {
      const session = db.getOperatorSession(token);
      if (session) {
        if (session.role !== 'admin') {
          return c.json({ ok: false, error: 'Rol no autorizado para esta operación' }, 403);
        }
        const targetSchoolId = c.req.param(schoolIdParam);
        if (!targetSchoolId || session.schoolId !== targetSchoolId) {
          return c.json({ ok: false, error: 'La sesión de administración no corresponde a esta escuela' }, 403);
        }
        if (!db.getSchoolAdminKey(session.schoolId, session.subjectId)) {
          return c.json({ ok: false, error: 'Administrador suspendido o revocado' }, 403);
        }
        c.set('admin', {
          kind: 'school_admin',
          actorRole: 'admin',
          actorId: session.subjectId,
          schoolId: session.schoolId,
        });
        await next();
        return;
      }
    }
    if (!cfg.required) {
      c.set('admin', DEV_OPEN_ACTOR);
      await next();
      return;
    }
    return c.json({ ok: false, error: 'Autenticación de administración requerida' }, 401);
  };
}
