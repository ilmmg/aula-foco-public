// Criptografía ES256 en el navegador compatible 100% con @aulafoco/core

export interface EcPublicJwk {
  readonly kty: 'EC';
  readonly crv: 'P-256';
  readonly x: string;
  readonly y: string;
}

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

export function canonicalJson(value: any): string {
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
  const keys = Object.keys(value).sort();
  const pairs = keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
  return '{' + pairs.join(',') + '}';
}

export async function jwkThumbprint(jwk: EcPublicJwk): Promise<string> {
  const canonical = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
  const data = new TextEncoder().encode(canonical);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base64urlEncode(hash);
}

export async function generateBrowserKeyPair(): Promise<{
  keyPair: CryptoKeyPair;
  publicJwk: EcPublicJwk;
  kid: string;
}> {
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

// Almacenamiento local de claves para tutores y docentes
export async function getOrCreateStoredKey(keyId: string): Promise<{
  keyPair: CryptoKeyPair;
  publicJwk: EcPublicJwk;
  kid: string;
}> {
  const privJson = localStorage.getItem(`af_priv_${keyId}`);
  const pubJson = localStorage.getItem(`af_pub_${keyId}`);

  if (privJson && pubJson) {
    try {
      const privJwk = JSON.parse(privJson);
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
      console.warn('Error cargando clave guardada, generando nueva:', e);
    }
  }

  const generated = await generateBrowserKeyPair();
  const exportedPriv = await crypto.subtle.exportKey('jwk', generated.keyPair.privateKey);
  localStorage.setItem(`af_priv_${keyId}`, JSON.stringify(exportedPriv));
  localStorage.setItem(`af_pub_${keyId}`, JSON.stringify(generated.publicJwk));
  return generated;
}

/** Firma ES256 (r||s, 64 bytes) en base64url de un texto de desafío. WebCrypto ya entrega r||s. */
export async function signText(privateKey: CryptoKey, text: string): Promise<string> {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: { name: 'SHA-256' } }, privateKey, new TextEncoder().encode(text));
  return base64urlEncode(sig);
}
