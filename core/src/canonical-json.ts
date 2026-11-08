// JSON canónico: subconjunto de JCS (RFC 8785) restringido a enteros seguros.
// Claves ordenadas por unidades UTF-16, sin espacios, escapes de JSON.stringify.
// Se exige que los bytes firmados YA estén en forma canónica: así se rechazan claves duplicadas,
// espacios, BOM, números con decimales o exponente y cualquier ambigüedad entre plataformas.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function canonicalize(value: Json): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(value)) throw new TypeError('solo se admiten enteros seguros');
      return Object.is(value, -0) ? '0' : String(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
      const keys = Object.keys(value).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k] as Json)}`).join(',')}}`;
    }
    default:
      throw new TypeError('valor no representable en JSON');
  }
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Devuelve el valor si `bytes` es exactamente su forma canónica; si no, null. */
export function parseCanonicalJson(bytes: Uint8Array): Json | null {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return null;
  }
  let parsed: Json;
  try {
    parsed = JSON.parse(text) as Json;
  } catch {
    return null;
  }
  let canonical: string;
  try {
    canonical = canonicalize(parsed);
  } catch {
    return null;
  }
  return canonical === text ? parsed : null;
}

export function canonicalBytes(value: Json): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
