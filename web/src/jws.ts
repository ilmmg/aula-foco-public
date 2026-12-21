// Decodificación UTF-8 segura de tokens JWS SOLO para inspección y lectura de padrones públicos
// en la consola web. No reemplaza la verificación criptográfica del backend ni de @aulafoco/core.

import { base64urlDecodeBytes, type EcPublicJwk } from './crypto.ts';

export interface DecodedJws<P = Record<string, unknown>> {
  readonly header: {
    readonly alg?: string;
    readonly kid?: string;
    readonly typ?: string;
  };
  readonly payload: P;
}

export interface GuardianRosterEntry {
  readonly gid: string;
  readonly jwk: EcPublicJwk;
  readonly status: 'active' | 'suspended';
}

export interface GuardianRosterPayload {
  readonly v: number;
  readonly schoolId: string;
  readonly studentId: string;
  readonly version: number;
  readonly iat: number;
  readonly grantPolicy: 'any' | 'all';
  readonly guardians: readonly GuardianRosterEntry[];
}

export interface ClassroomRosterPayload {
  readonly v: number;
  readonly schoolId: string;
  readonly classroomId: string;
  readonly version: number;
  readonly iat: number;
  readonly teachers: ReadonlyArray<{ readonly tid: string; readonly jwk: EcPublicJwk }>;
  readonly students: readonly string[];
}

export interface GrantPayload {
  readonly v: number;
  readonly gid: string;
  readonly schoolId: string;
  readonly studentId: string;
  readonly seq: number;
  readonly iat: number;
  readonly validFrom: number;
  readonly validUntil: number;
  readonly windows: ReadonlyArray<readonly [number, number]>;
  readonly classroomIds?: readonly string[];
}

export interface RevokePayload {
  readonly v: number;
  readonly gid: string;
  readonly schoolId: string;
  readonly studentId: string;
  readonly seq: number;
  readonly iat: number;
}

export interface CommandPayload {
  readonly v: number;
  readonly cmdId: string;
  readonly schoolId: string;
  readonly classroomId: string;
  readonly tid: string;
  readonly action: 'lock' | 'unlock';
  readonly sessionId: string;
  readonly iat: number;
  readonly nbf?: number;
  readonly exp?: number;
}

const textDecoder = new TextDecoder('utf-8');

export function decodeJws<P = Record<string, unknown>>(token: string): DecodedJws<P> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(textDecoder.decode(base64urlDecodeBytes(parts[0]))) as DecodedJws['header'];
    const payload = JSON.parse(textDecoder.decode(base64urlDecodeBytes(parts[1]))) as P;
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return null;
    return { header, payload };
  } catch {
    return null;
  }
}

export function jwsTypeLabel(typ: string | undefined): string {
  switch (typ) {
    case 'af-guardians+jws':
      return 'Padrón de tutores';
    case 'af-classroom+jws':
      return 'Padrón de aula';
    case 'af-grant+jws':
      return 'Autorización tutor';
    case 'af-revoke+jws':
      return 'Revocación tutor';
    case 'af-cmd+jws':
      return 'Orden docente';
    case 'af-time+jws':
      return 'Atestación de hora';
    default:
      return typ ?? 'Token JWS';
  }
}
