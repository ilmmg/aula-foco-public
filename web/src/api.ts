import { loadExistingRoleKey, signText, type EcPublicJwk } from './crypto.ts';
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

export type StudentSignal = 'active' | 'no_signal' | 'unenrolled';

export interface StudentAck {
  readonly studentId: string;
  readonly deviceEnrolled: boolean;
  readonly locked: boolean | null;
  readonly reason: string | null;
  readonly lockedUntil: number | null;
  readonly quality: string | null;
  readonly updatedAt: number | null;
  readonly connected?: boolean;
  readonly lastSeenAt?: number | null;
  readonly signal?: StudentSignal;
  readonly noSignal?: boolean;
}

export interface ClassroomStatusResponse {
  readonly ok: boolean;
  readonly sessionActive?: boolean;
  readonly noSignalThresholdMs?: number;
  readonly acks?: StudentAck[];
  readonly error?: string;
}

export interface SchoolAdminItem {
  readonly adminId: string;
  readonly status: 'active' | 'suspended';
  readonly publicJwk: EcPublicJwk;
  readonly createdAt: number;
}

export interface AuditChain {
  readonly valid: boolean;
  readonly total: number;
  readonly brokenAtSeq: number | null;
}

export interface AuditEntry {
  readonly seq: number;
  readonly schoolId: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly action: string;
  readonly targetId: string | null;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly entryHash: string;
  readonly createdAt: number;
}

export interface SchoolAuditResponse {
  readonly ok: boolean;
  readonly chain?: AuditChain;
  readonly entries?: AuditEntry[];
  readonly error?: string;
}

export type OperatorRole = 'guardian' | 'teacher' | 'admin';

export type AdminAuthMode =
  | { readonly kind: 'master' }
  | { readonly kind: 'admin_key'; readonly adminId: string; readonly kid: string }
  | { readonly kind: 'dev_open' };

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
      res.status === 401
        ? 'Se requiere autenticación de administración o sesión válida (HTTP 401).'
        : res.status === 403
          ? 'No tenés permisos para realizar esta operación (HTTP 403).'
          : res.status === 413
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

const ADMIN_MASTER_TOKEN_KEY = 'af_admin_master_token';

function adminIdentityStorageKey(schoolId: string): string {
  return `af_admin_identity_${schoolId}`;
}

export function getAdminMasterToken(): string | null {
  const raw = sessionStorage.getItem(ADMIN_MASTER_TOKEN_KEY)?.trim() ?? '';
  return raw.length > 0 ? raw : null;
}

export function setAdminMasterToken(token: string | null): void {
  const clean = token?.trim() ?? '';
  if (clean.length > 0) {
    sessionStorage.setItem(ADMIN_MASTER_TOKEN_KEY, clean);
  } else {
    sessionStorage.removeItem(ADMIN_MASTER_TOKEN_KEY);
  }
}

export function getSavedAdminIdentity(schoolId: string): { adminId: string; kid: string } | null {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(adminIdentityStorageKey(schoolId)) ?? 'null');
    if (
      parsed &&
      typeof parsed.adminId === 'string' &&
      parsed.adminId.length > 0 &&
      typeof parsed.kid === 'string' &&
      parsed.kid.length > 0
    ) {
      return { adminId: parsed.adminId, kid: parsed.kid };
    }
  } catch {
    sessionStorage.removeItem(adminIdentityStorageKey(schoolId));
  }
  return null;
}

export function saveAdminIdentity(schoolId: string, adminId: string, kid: string): void {
  sessionStorage.setItem(adminIdentityStorageKey(schoolId), JSON.stringify({ adminId, kid }));
}

export function clearAdminSession(schoolId: string): void {
  const saved = getSavedAdminIdentity(schoolId);
  if (saved) {
    clearOperatorSession('admin', schoolId, schoolId, saved.adminId, saved.kid);
  }
  sessionStorage.removeItem(adminIdentityStorageKey(schoolId));
}

export function getActiveAdminMode(schoolId: string): AdminAuthMode {
  if (getAdminMasterToken()) {
    return { kind: 'master' };
  }
  const saved = getSavedAdminIdentity(schoolId);
  if (saved) {
    const cached = readCachedSessionToken('admin', schoolId, schoolId, saved.adminId, saved.kid);
    if (cached) {
      return { kind: 'admin_key', adminId: saved.adminId, kid: saved.kid };
    }
  }
  return { kind: 'dev_open' };
}

function sessionCacheKey(
  role: OperatorRole,
  schoolId: string,
  scopeId: string,
  subjectId: string,
  kid: string,
) {
  return `af_session_${role}_${schoolId}_${scopeId}_${subjectId}_${kid}`;
}

function readCachedSessionToken(
  role: OperatorRole,
  schoolId: string,
  scopeId: string,
  subjectId: string,
  kid: string,
): string | null {
  const cacheKey = sessionCacheKey(role, schoolId, scopeId, subjectId, kid);
  try {
    const cached = JSON.parse(sessionStorage.getItem(cacheKey) ?? 'null');
    if (cached && typeof cached.token === 'string' && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }
  } catch {
    sessionStorage.removeItem(cacheKey);
  }
  return null;
}

export function clearOperatorSession(
  role: OperatorRole,
  schoolId: string,
  scopeId: string,
  subjectId: string,
  kid: string,
) {
  sessionStorage.removeItem(sessionCacheKey(role, schoolId, scopeId, subjectId, kid));
}

/**
 * Sesión de tutor, docente o administrador por desafío firmado. Se guarda en sessionStorage atada
 * a la huella de la clave (kid) y deduplica intentos concurrentes de inicio de sesión.
 */
export async function operatorSession(
  role: OperatorRole,
  schoolId: string,
  scopeId: string,
  subjectId: string,
  privateKey: CryptoKey,
  kid: string,
  forceRefresh = false,
): Promise<string> {
  const cacheKey = sessionCacheKey(role, schoolId, scopeId, subjectId, kid);
  if (!forceRefresh) {
    const cached = readCachedSessionToken(role, schoolId, scopeId, subjectId, kid);
    if (cached) return cached;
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
 * Ejecuta una llamada autenticada como tutor, docente o administrador; si la sesión guardada fue
 * invalidada (p. ej. tras reiniciar el servidor o vencer), la renueva una sola vez y reintenta.
 */
export async function operatorApi<T = Record<string, any>>(
  path: string,
  auth: {
    role: OperatorRole;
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

/**
 * Llamada a rutas de administración escolar.
 * Usa el token maestro (`sessionStorage`) si está cargado; de lo contrario, usa la sesión `'admin'`
 * asociada a `schoolId` (renovándola una vez ante `401` si existe la clave local ES256).
 * En modo `--dev` sin credenciales, envía la petición sin encabezado Authorization.
 */
export async function adminApi<T = Record<string, any>>(
  path: string,
  options: {
    schoolId?: string;
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<ApiResult<T>> {
  const reqOpts = {
    method: options.method,
    body: options.body,
    signal: options.signal,
  };

  const masterToken = getAdminMasterToken();
  if (masterToken) {
    return api<T>(path, { ...reqOpts, token: masterToken });
  }

  if (options.schoolId) {
    const saved = getSavedAdminIdentity(options.schoolId);
    if (saved) {
      let token = readCachedSessionToken('admin', options.schoolId, options.schoolId, saved.adminId, saved.kid);
      if (token) {
        const first = await api<T>(path, { ...reqOpts, token });
        if (first.status !== 401) {
          return first;
        }
        clearOperatorSession('admin', options.schoolId, options.schoolId, saved.adminId, saved.kid);
      }

      const existingKey = await loadExistingRoleKey('admin', saved.adminId);
      if (existingKey && existingKey.kid === saved.kid) {
        try {
          token = await operatorSession(
            'admin',
            options.schoolId,
            options.schoolId,
            saved.adminId,
            existingKey.keyPair.privateKey,
            existingKey.kid,
            true,
          );
          return await api<T>(path, { ...reqOpts, token });
        } catch (err) {
          clearAdminSession(options.schoolId);
          return {
            status: 401,
            data: {
              ok: false,
              error: err instanceof Error ? err.message : 'La sesión de administración expiró. Volvé a iniciar sesión.',
            } as T,
          };
        }
      }
      clearAdminSession(options.schoolId);
    }
  }

  return api<T>(path, reqOpts);
}

export async function listSchoolAdmins(schoolId: string): Promise<ApiResult<{ ok: boolean; admins?: SchoolAdminItem[]; error?: string }>> {
  return adminApi<{ ok: boolean; admins?: SchoolAdminItem[]; error?: string }>(`/schools/${schoolId}/admins`, {
    schoolId,
  });
}

export async function registerSchoolAdmin(
  schoolId: string,
  payload: { adminId: string; publicJwk: EcPublicJwk; status?: 'active' | 'suspended' },
): Promise<ApiResult<{ ok: boolean; admin?: SchoolAdminItem; error?: string }>> {
  return adminApi<{ ok: boolean; admin?: SchoolAdminItem; error?: string }>(`/schools/${schoolId}/admins`, {
    schoolId,
    method: 'POST',
    body: payload,
  });
}

export async function getSchoolAudit(schoolId: string, limit = 30): Promise<ApiResult<SchoolAuditResponse>> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  return adminApi<SchoolAuditResponse>(`/schools/${schoolId}/audit?limit=${safeLimit}`, {
    schoolId,
  });
}

/** Alumno de la demo: ID interno fijo de la escuela; el servidor devuelve su seudónimo. */
export const DEMO_INTERNAL_ID = 'alumno-1';
export const DEMO_ALIAS = 'Juan Pérez (demo)';

export async function demoStudentId(schoolId: string): Promise<string> {
  const res = await adminApi(`/schools/${schoolId}/students`, {
    schoolId,
    body: { internalId: DEMO_INTERNAL_ID },
  });
  if (!res.data.ok) throw new Error(res.data.error ?? 'No se pudo obtener el alumno de demo.');
  if (!aliasOf(schoolId, res.data.studentId)) setAlias(schoolId, res.data.studentId, DEMO_ALIAS);
  return res.data.studentId;
}

export function isValidId(value: string): boolean {
  return ID_RE.test(value);
}
