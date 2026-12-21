// Inicio de sesión de tutores y docentes por desafío firmado, sin contraseñas ni email. Ya tienen un
// par ES256 registrado por la escuela (el mismo que firma sus autorizaciones u órdenes):
//
// 1. POST /api/auth/challenge → { challengeId, nonce } (un solo uso, 60 s).
// 2. POST /api/auth/login con la firma de
//    `af-operator-auth:v1:<nonce>:<role>:<schoolId>:<scopeId>:<subjectId>` → token de sesión (12 h).
// 3. Authorization: Bearer <token> en las rutas de tutor o docente.
//
// El servidor guarda solo el hash del token. La sesión queda atada a un rol, una escuela, un alcance
// (alumno o aula) y un sujeto (gid o tid).

import type { Context, MiddlewareHandler } from 'hono';
import { randomBytes } from 'node:crypto';
import { ID_RE } from '../../../core/src/schema.ts';
import { b64uEncode } from '../../../core/src/base64url.ts';
import type { Database, OperatorRole, OperatorSession } from '../db.ts';
import { challengeText, randomNonce, verifyChallengeSignature } from '../crypto/es256.ts';

const CHALLENGE_TTL_MS = 60_000;
const MAX_PENDING_CHALLENGES = 10_000;

export class ChallengeStore {
  private pending = new Map<string, { nonce: string; expiresAt: number }>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  issue(): { challengeId: string; nonce: string; expiresAt: number } {
    const now = this.now();
    if (this.pending.size >= MAX_PENDING_CHALLENGES) {
      for (const [id, c] of this.pending) if (c.expiresAt <= now) this.pending.delete(id);
      if (this.pending.size >= MAX_PENDING_CHALLENGES) this.pending.clear();
    }
    const challengeId = b64uEncode(randomBytes(16));
    const nonce = randomNonce();
    const expiresAt = now + CHALLENGE_TTL_MS;
    this.pending.set(challengeId, { nonce, expiresAt });
    return { challengeId, nonce, expiresAt };
  }

  /** Consume el desafío: se puede usar una sola vez, acierte o no la firma. */
  take(challengeId: string): string | null {
    const entry = this.pending.get(challengeId);
    this.pending.delete(challengeId);
    if (!entry || entry.expiresAt <= this.now()) return null;
    return entry.nonce;
  }
}

export type LoginOutcome =
  | { readonly ok: true; readonly token: string; readonly expiresAt: number }
  | { readonly ok: false; readonly status: 400 | 403; readonly error: string };

export function login(db: Database, challenges: ChallengeStore, body: Record<string, unknown>): LoginOutcome {
  const { challengeId, role, schoolId, scopeId, subjectId, sig } = body;
  if (typeof challengeId !== 'string' || typeof sig !== 'string') return { ok: false, status: 400, error: 'challengeId y sig requeridos' };
  if (role !== 'guardian' && role !== 'teacher' && role !== 'admin') {
    return { ok: false, status: 400, error: "role debe ser 'guardian', 'teacher' o 'admin'" };
  }
  for (const value of [schoolId, scopeId, subjectId]) {
    if (typeof value !== 'string' || !ID_RE.test(value)) return { ok: false, status: 400, error: 'schoolId, scopeId o subjectId inválido' };
  }
  const s = schoolId as string;
  const scope = scopeId as string;
  const subject = subjectId as string;
  if (role === 'admin' && scope !== s) {
    return { ok: false, status: 400, error: 'Para role admin, scopeId debe coincidir con schoolId' };
  }
  const nonce = challenges.take(challengeId);
  if (nonce === null) return { ok: false, status: 403, error: 'Desafío inválido o vencido' };

  const key =
    role === 'guardian'
      ? db.getGuardianKey(s, scope, subject)
      : role === 'teacher'
        ? db.getTeacherKey(s, scope, subject)
        : db.getSchoolAdminKey(s, subject);
  if (!key || !verifyChallengeSignature(key, challengeText.operator(nonce, role, s, scope, subject), sig)) {
    // Mismo mensaje si no existe el operador o si la firma falla: no revela quién está registrado.
    return { ok: false, status: 403, error: 'Credenciales inválidas' };
  }
  const session = db.createOperatorSession(role, s, scope, subject);
  return { ok: true, ...session };
}

export type OperatorVariables = { operator: OperatorSession };

/** Exige una sesión del rol indicado. Deja la sesión en `c.get('operator')`. */
export function requireOperator(db: Database, role: OperatorRole): MiddlewareHandler<{ Variables: OperatorVariables }> {
  return async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
    const session = match ? db.getOperatorSession(match[1] as string) : null;
    if (!session) return c.json({ ok: false, error: 'Sesión requerida: iniciar sesión con /api/auth/login' }, 401);
    if (session.role !== role) return c.json({ ok: false, error: 'Rol no autorizado para esta operación' }, 403);
    c.set('operator', session);
    await next();
  };
}

/** Clave para el límite de peticiones por operador (además del límite por IP). */
export function operatorKey(c: Context<{ Variables: OperatorVariables }>): string {
  const op = c.get('operator');
  return `${op.role}:${op.schoolId}:${op.scopeId}:${op.subjectId}`;
}
