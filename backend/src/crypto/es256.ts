// Firmas ES256 sobre textos de desafío (no JWS): ECDSA P-256 / SHA-256, firma r||s de 64 bytes en
// base64url, igual que en los JWS del protocolo. La clave pública siempre sale de la base, nunca del
// mensaje.

import { randomBytes, verify } from 'node:crypto';
import { b64uDecode, b64uEncode } from '../../../core/src/base64url.ts';
import { publicKeyObject } from '../../../core/src/jwk.ts';
import type { EcPublicJwk } from '../../../core/src/types.ts';

export const SIGNATURE_RE = /^[A-Za-z0-9_-]{86}$/;

export function verifyChallengeSignature(jwk: EcPublicJwk, message: string, signatureB64u: string): boolean {
  if (!SIGNATURE_RE.test(signatureB64u)) return false;
  const signature = b64uDecode(signatureB64u);
  const key = publicKeyObject(jwk);
  if (signature === null || signature.length !== 64 || key === null) return false;
  try {
    return verify('sha256', Buffer.from(message, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, signature);
  } catch {
    return false;
  }
}

/** Nonce aleatorio de 256 bits en base64url (43 caracteres). */
export function randomNonce(): string {
  return b64uEncode(randomBytes(32));
}

/** Textos que se firman. El prefijo fija el propósito: una firma no sirve para otro contexto. */
export const challengeText = {
  enroll: (schoolId: string, studentId: string, ticket: string) => `af-enroll:v1:${schoolId}:${studentId}:${ticket}`,
  ws: (nonce: string) => `af-ws-auth:v1:${nonce}`,
  operator: (nonce: string, role: string, schoolId: string, scopeId: string, subjectId: string) =>
    `af-operator-auth:v1:${nonce}:${role}:${schoolId}:${scopeId}:${subjectId}`,
};
