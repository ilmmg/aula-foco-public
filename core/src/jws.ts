// JWS compacto (RFC 7515) con un perfil cerrado:
//   cabecera = exactamente {"alg":"ES256","kid":<huella RFC 7638>,"typ":<tipo de mensaje>} en JSON canónico
//   firma    = ECDSA P-256 / SHA-256 en formato r||s de 64 bytes
// Se rechazan "none", HMAC, claves embebidas (jwk/jku/x5u) y cualquier cabecera extra.
// Las claves de verificación salen SOLO del estado local del dispositivo, nunca del token.

import { sign as cryptoSign, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { b64uDecode, b64uEncode } from './base64url.ts';
import { canonicalBytes, parseCanonicalJson, type Json } from './canonical-json.ts';
import { MESSAGE_TYPES, type MessageType } from './types.ts';

export interface ParsedJws {
  readonly typ: MessageType;
  readonly kid: string;
  readonly payload: { readonly [key: string]: Json };
  readonly signingInput: Uint8Array;
  readonly signature: Uint8Array;
}

export type JwsParseError = 'TOO_LARGE' | 'MALFORMED' | 'NON_CANONICAL' | 'UNSUPPORTED_ALG' | 'UNKNOWN_TYPE';

export type JwsParseResult =
  | { readonly ok: true; readonly value: ParsedJws }
  | { readonly ok: false; readonly error: JwsParseError; readonly detail: string };

const KID_RE = /^[A-Za-z0-9_-]{43}$/;

function isRecord(value: unknown): value is { [key: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const TOKEN_CHARS = /^[A-Za-z0-9_.-]*$/;

/** Descripción segura para mensajes de error: nunca invoca toString de datos no confiables. */
function describe(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value.slice(0, 40));
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

export function parseJws(token: unknown, maxLength: number): JwsParseResult {
  if (typeof token !== 'string') return { ok: false, error: 'MALFORMED', detail: 'el token no es texto' };
  // Primero el alfabeto: así el largo se mide en caracteres ASCII (= bytes) en todas las plataformas.
  if (!TOKEN_CHARS.test(token)) return { ok: false, error: 'MALFORMED', detail: 'caracteres fuera de base64url y "."' };
  if (token.length > maxLength) return { ok: false, error: 'TOO_LARGE', detail: `más de ${maxLength} caracteres` };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, error: 'MALFORMED', detail: 'se esperaban 3 partes' };
  const [h, p, s] = parts as [string, string, string];

  const headerBytes = b64uDecode(h);
  const payloadBytes = b64uDecode(p);
  const signature = b64uDecode(s);
  if (headerBytes === null || payloadBytes === null || signature === null) {
    return { ok: false, error: 'MALFORMED', detail: 'base64url inválido' };
  }

  const headerResult = parseCanonicalJson(headerBytes);
  if (!headerResult.ok) return { ok: false, error: 'NON_CANONICAL', detail: 'cabecera no canónica' };
  const header = headerResult.value;
  if (!isRecord(header)) return { ok: false, error: 'MALFORMED', detail: 'cabecera no es un objeto' };
  if (header.alg !== 'ES256') return { ok: false, error: 'UNSUPPORTED_ALG', detail: `alg=${describe(header.alg)}` };
  const headerKeys = Object.keys(header).sort().join(',');
  if (headerKeys !== 'alg,kid,typ') {
    return { ok: false, error: 'MALFORMED', detail: `cabecera con claves no permitidas: ${headerKeys}` };
  }
  const typ = header.typ;
  if (typeof typ !== 'string' || !(MESSAGE_TYPES as readonly string[]).includes(typ)) {
    return { ok: false, error: 'UNKNOWN_TYPE', detail: `typ=${describe(typ)}` };
  }
  const kid = header.kid;
  if (typeof kid !== 'string' || !KID_RE.test(kid)) return { ok: false, error: 'MALFORMED', detail: 'kid inválido' };

  const payloadResult = parseCanonicalJson(payloadBytes);
  if (!payloadResult.ok) return { ok: false, error: 'NON_CANONICAL', detail: 'carga útil no canónica' };
  const payload = payloadResult.value;
  if (!isRecord(payload)) return { ok: false, error: 'MALFORMED', detail: 'carga útil no es un objeto' };

  if (signature.length !== 64) return { ok: false, error: 'MALFORMED', detail: 'la firma debe tener 64 bytes (r||s)' };

  return {
    ok: true,
    value: {
      typ: typ as MessageType,
      kid,
      payload,
      signingInput: new TextEncoder().encode(`${h}.${p}`),
      signature,
    },
  };
}

export function verifySignature(parsed: ParsedJws, key: KeyObject): boolean {
  try {
    return cryptoVerify('sha256', parsed.signingInput, { key, dsaEncoding: 'ieee-p1363' }, parsed.signature);
  } catch {
    return false;
  }
}

/** Firma un mensaje. Lo usan el backend, la app del tutor/docente y las pruebas; nunca el alumno. */
export function signJws(typ: MessageType, kid: string, payload: Json, privateKey: KeyObject): string {
  const header = b64uEncode(canonicalBytes({ alg: 'ES256', kid, typ }));
  const body = b64uEncode(canonicalBytes(payload));
  const signature = cryptoSign('sha256', new TextEncoder().encode(`${header}.${body}`), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${header}.${body}.${b64uEncode(new Uint8Array(signature))}`;
}
