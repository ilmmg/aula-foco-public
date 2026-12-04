import { signText } from './crypto.ts';
import { aliasOf, setAlias } from './aliases.ts';

export async function api(path: string, options: { method?: string; body?: unknown; token?: string | null } = {}) {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  return { status: res.status, data };
}

/**
 * Sesión de tutor o docente por desafío firmado. Se guarda en sessionStorage (se pierde al cerrar la
 * pestaña) y se renueva sola cuando vence.
 */
export async function operatorSession(
  role: 'guardian' | 'teacher',
  schoolId: string,
  scopeId: string,
  subjectId: string,
  privateKey: CryptoKey,
): Promise<string> {
  const cacheKey = `af_session_${role}_${schoolId}_${scopeId}_${subjectId}`;
  const cached = JSON.parse(sessionStorage.getItem(cacheKey) ?? 'null');
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const challenge = await api('/auth/challenge', { body: {} });
  if (!challenge.data.ok) throw new Error(challenge.data.error);
  const { challengeId, nonce } = challenge.data;
  const sig = await signText(privateKey, `af-operator-auth:v1:${nonce}:${role}:${schoolId}:${scopeId}:${subjectId}`);
  const login = await api('/auth/login', { body: { challengeId, role, schoolId, scopeId, subjectId, sig } });
  if (!login.data.ok) throw new Error(`No se pudo iniciar sesión: ${login.data.error}`);
  sessionStorage.setItem(cacheKey, JSON.stringify({ token: login.data.token, expiresAt: login.data.expiresAt }));
  return login.data.token;
}

/** Alumno de la demo: ID interno fijo de la escuela; el servidor devuelve su seudónimo. */
export const DEMO_INTERNAL_ID = 'alumno-1';
export const DEMO_ALIAS = 'Juan Pérez (demo)';

export async function demoStudentId(schoolId: string): Promise<string> {
  const res = await api(`/schools/${schoolId}/students`, { body: { internalId: DEMO_INTERNAL_ID } });
  if (!res.data.ok) throw new Error(res.data.error);
  // El nombre de la demo queda solo en este navegador, como cualquier alias.
  if (!aliasOf(schoolId, res.data.studentId)) setAlias(schoolId, res.data.studentId, DEMO_ALIAS);
  return res.data.studentId;
}
