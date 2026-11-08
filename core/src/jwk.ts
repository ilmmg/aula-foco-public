import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { b64uDecode } from './base64url.ts';
import type { EcPublicJwk } from './types.ts';

/**
 * Valida una clave pública EC P-256 en formato JWK. Solo admite exactamente kty, crv, x, y:
 * rechaza claves privadas ("d") y parámetros extra. Verifica que el punto esté en la curva.
 */
export function parsePublicJwk(value: unknown): EcPublicJwk | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 4 || keys.join(',') !== 'crv,kty,x,y') return null;
  if (record.kty !== 'EC' || record.crv !== 'P-256') return null;
  if (typeof record.x !== 'string' || typeof record.y !== 'string') return null;
  const x = b64uDecode(record.x);
  const y = b64uDecode(record.y);
  if (x === null || y === null || x.length !== 32 || y.length !== 32) return null;
  const jwk: EcPublicJwk = { kty: 'EC', crv: 'P-256', x: record.x, y: record.y };
  return publicKeyObject(jwk) === null ? null : jwk;
}

const keyCache = new Map<string, KeyObject>();

/** Convierte a KeyObject de Node. Devuelve null si el punto no es válido. */
export function publicKeyObject(jwk: EcPublicJwk): KeyObject | null {
  const cacheKey = `${jwk.x}.${jwk.y}`;
  const cached = keyCache.get(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' });
    if (keyCache.size > 1_024) keyCache.clear();
    keyCache.set(cacheKey, key);
    return key;
  } catch {
    return null;
  }
}

/** Huella RFC 7638 (SHA-256, base64url). Se usa como `kid` en la cabecera JWS. */
export function jwkThumbprint(jwk: EcPublicJwk): string {
  const json = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
  return createHash('sha256').update(json, 'utf8').digest('base64url');
}
