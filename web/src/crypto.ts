// Criptografía ES256 en el navegador compatible 100 % con @aulafoco/core

export interface EcPublicJwk {
  readonly kty: 'EC';
  readonly crv: 'P-256';
  readonly x: string;
  readonly y: string;
}

export interface StoredKeyInfo {
  readonly keyPair: CryptoKeyPair;
  readonly publicJwk: EcPublicJwk;
  readonly kid: string;
}

export type KeyRole = 'guardian' | 'teacher' | 'device' | 'admin';

export function base64urlEncode(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function base64urlDecodeBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomNonce(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64urlEncode(bytes);
}

export function randomId(prefix: string): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return `${prefix}-${base64urlEncode(bytes)}`;
}

export function sameEcPublicJwk(a: EcPublicJwk | null | undefined, b: EcPublicJwk | null | undefined): boolean {
  if (!a || !b) return false;
  return a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) throw new TypeError('Solo enteros seguros');
      return Object.is(value, -0) ? '0' : String(value);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  const pairs = keys
    .filter((k) => rec[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`);
  return '{' + pairs.join(',') + '}';
}

export async function jwkThumbprint(jwk: EcPublicJwk): Promise<string> {
  const canonical = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
  const data = new TextEncoder().encode(canonical);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base64urlEncode(hash);
}

export async function generateBrowserKeyPair(): Promise<StoredKeyInfo> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const rawJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicJwk: EcPublicJwk = {
    kty: 'EC',
    crv: 'P-256',
    x: rawJwk.x!,
    y: rawJwk.y!,
  };
  const kid = await jwkThumbprint(publicJwk);
  return { keyPair, publicJwk, kid };
}

export async function signJwsInBrowser(
  typ: string,
  kid: string,
  payload: Record<string, unknown>,
  privateKey: CryptoKey,
): Promise<string> {
  const header = { alg: 'ES256', kid, typ };
  const h = base64urlEncode(new TextEncoder().encode(canonicalJson(header)));
  const p = base64urlEncode(new TextEncoder().encode(canonicalJson(payload)));
  const signingInput = `${h}.${p}`;
  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  const s = base64urlEncode(sigBuffer);
  return `${signingInput}.${s}`;
}

export async function loadExistingRoleKey(role: KeyRole, keyId: string): Promise<StoredKeyInfo | null> {
  const privKeyName = `af_priv_${role}_${keyId}`;
  const pubKeyName = `af_pub_${role}_${keyId}`;
  const privJson = localStorage.getItem(privKeyName);
  const pubJson = localStorage.getItem(pubKeyName);
  if (!privJson || !pubJson) return null;
  try {
    const privJwk = JSON.parse(privJson) as JsonWebKey;
    const publicJwk = JSON.parse(pubJson) as EcPublicJwk;
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      privJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign'],
    );
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      publicJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['verify'],
    );
    const kid = await jwkThumbprint(publicJwk);
    return { keyPair: { privateKey, publicKey }, publicJwk, kid };
  } catch (e) {
    console.warn('Error cargando clave guardada:', e);
    return null;
  }
}

/**
 * Almacenamiento local de claves separado por rol para evitar colisiones si un tutor y un docente
 * comparten el mismo identificador.
 */
export async function getOrCreateRoleKey(role: KeyRole, keyId: string): Promise<StoredKeyInfo> {
  const existing = await loadExistingRoleKey(role, keyId);
  if (existing) return existing;

  const privKeyName = `af_priv_${role}_${keyId}`;
  const pubKeyName = `af_pub_${role}_${keyId}`;
  const generated = await generateBrowserKeyPair();
  const exportedPriv = await crypto.subtle.exportKey('jwk', generated.keyPair.privateKey);
  localStorage.setItem(privKeyName, JSON.stringify(exportedPriv));
  localStorage.setItem(pubKeyName, JSON.stringify(generated.publicJwk));
  return generated;
}

/** Mantiene compatibilidad con llamadas directas existentes. */
export async function getOrCreateStoredKey(keyId: string): Promise<StoredKeyInfo> {
  return getOrCreateRoleKey('device', keyId);
}

/** Firma ES256 (r||s, 64 bytes) en base64url de un texto de desafío. WebCrypto ya entrega r||s. */
export async function signText(privateKey: CryptoKey, text: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    privateKey,
    new TextEncoder().encode(text),
  );
  return base64urlEncode(sig);
}
