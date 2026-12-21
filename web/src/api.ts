import { signText, type EcPublicJwk } from './crypto.ts';
import { aliasOf, setAlias } from './aliases.ts';

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface SchoolSummary {
  readonly id: string;
  readonly name: string;
}

export interface SchoolInfo extends SchoolSummary {
  readonly schoolKey: EcPublicJwk;
  readonly timeKey: EcPublicJwk;
  readonly schoolKid: string;
  readonly timeKid: string;
}

export interface StudentItem {
  readonly studentId: string;
  readonly deviceEnrolled: boolean;
}

export interface ClassroomItem {
  readonly classroom_id: string;
  readonly name: string;
  readonly version: number;
}

export interface StudentAck {
  readonly studentId: string;
  readonly deviceEnrolled: boolean;
  readonly locked: boolean | null;
  readonly reason: string | null;
  readonly lockedUntil: number | null;
  readonly quality: string | null;
  readonly updatedAt: number | null;
}

export interface ApiResult<T = Record<string, any>> {
  readonly status: number;
  readonly data: T;
}

export async function api<T = Record<string, any>>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null; signal?: AbortSignal } = {},
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers: {
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: options.signal,
    });
    const fallbackError =
      res.status === 413
        ? 'El contenido enviado es demasiado grande (HTTP 413).'
        : res.status === 409
          ? 'Conflicto con el estado actual del recurso (HTTP 409).'
          : res.status === 404
            ? 'Recurso no encontrado (HTTP 404).'
            : res.status === 429
              ? 'Demasiadas peticiones. Esperá unos segundos y volvé a intentar (HTTP 429).'
              : `Error HTTP ${res.status}`;
    const data = (await res.json().catch(() => ({ ok: false, error: fallbackError }))) as T;
    return { status: res.status, data };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      status: 0,
      data: { ok: false, error: 'No se pudo conectar con el servidor. Verificá que el backend esté activo.' } as T,
    };
  }
}

export async function checkHealth(): Promise<boolean> {
  try {
    const res = await fetch('/api/schools', { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

const sessionInFlight = new Map<string, Promise<string>>();

function sessionCacheKey(
  role: 'guardian' | 'teacher',
  schoolId: string,
  scopeId: string,
  subjectId: string,
  kid: string,
) {
  return `af_session_${role}_${schoolId}_${scopeId}_${subjectId}_${kid}`;
}

export function clearOperatorSession(
  role: 'guardian' | 'teacher',
  schoolId: string,
  scopeId: string,
  subjectId: string,
  kid: string,
) {
  sessionStorage.removeItem(sessionCacheKey(role, schoolId, scopeId, subjectId, kid));
}

/**
 * Sesión de tutor o docente por desafío firmado. Se guarda en sessionStorage atada a la huella de
 * la clave (kid) y deduplica intentos concurrentes de inicio de sesión.
 */
export async function operatorSession(
  role: 'guardian' | 'teacher',
  schoolId: string,
  scopeId: string,
  subjectId: string,
  privateKey: CryptoKey,
  kid: string,
  forceRefresh = false,
): Promise<string> {
  const cacheKey = sessionCacheKey(role, schoolId, scopeId, subjectId, kid);
  if (!forceRefresh) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) ?? 'null');
      if (cached && typeof cached.token === 'string' && cached.expiresAt > Date.now() + 60_000) {
        return cached.token;
      }
    } catch {
      sessionStorage.removeItem(cacheKey);
    }
  } else {
    sessionStorage.removeItem(cacheKey);
  }

  let pending = sessionInFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const challenge = await api('/auth/challenge', { body: {} });
      if (!challenge.data.ok) {
        throw new Error(challenge.data.error ?? 'No se pudo obtener el desafío de autenticación.');
      }
      const { challengeId, nonce } = challenge.data;
      const sig = await signText(
        privateKey,
        `af-operator-auth:v1:${nonce}:${role}:${schoolId}:${scopeId}:${subjectId}`,
      );
      const login = await api('/auth/login', {
        body: { challengeId, role, schoolId, scopeId, subjectId, sig },
      });
      if (!login.data.ok) {
        throw new Error(login.data.error ? `No se pudo iniciar sesión: ${login.data.error}` : 'Credenciales inválidas.');
      }
      sessionStorage.setItem(
        cacheKey,
        JSON.stringify({ token: login.data.token, expiresAt: login.data.expiresAt }),
      );
      return login.data.token as string;
    })().finally(() => {
      sessionInFlight.delete(cacheKey);
    });
    sessionInFlight.set(cacheKey, pending);
  }
  return pending;
}

/**
 * Ejecuta una llamada autenticada como tutor o docente; si la sesión guardada fue invalidada
 * (p. ej. tras reiniciar el servidor o vencer), la renueva una sola vez y reintenta.
 */
export async function operatorApi<T = Record<string, any>>(
  path: string,
  auth: {
    role: 'guardian' | 'teacher';
    schoolId: string;
    scopeId: string;
    subjectId: string;
    privateKey: CryptoKey;
    kid: string;
  },
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<ApiResult<T>> {
  let token = await operatorSession(auth.role, auth.schoolId, auth.scopeId, auth.subjectId, auth.privateKey, auth.kid);
  let res = await api<T>(path, { ...options, token });
  if (res.status === 401) {
    token = await operatorSession(auth.role, auth.schoolId, auth.scopeId, auth.subjectId, auth.privateKey, auth.kid, true);
    res = await api<T>(path, { ...options, token });
  }
  return res;
}

/** Alumno de la demo: ID interno fijo de la escuela; el servidor devuelve su seudónimo. */
export const DEMO_INTERNAL_ID = 'alumno-1';
export const DEMO_ALIAS = 'Juan Pérez (demo)';

export async function demoStudentId(schoolId: string): Promise<string> {
  const res = await api(`/schools/${schoolId}/students`, { body: { internalId: DEMO_INTERNAL_ID } });
  if (!res.data.ok) throw new Error(res.data.error ?? 'No se pudo obtener el alumno de demo.');
  if (!aliasOf(schoolId, res.data.studentId)) setAlias(schoolId, res.data.studentId, DEMO_ALIAS);
  return res.data.studentId;
}

export function isValidId(value: string): boolean {
  return ID_RE.test(value);
}
