// JSON canónico: subconjunto de JCS (RFC 8785) pensado para que Swift, Kotlin y TypeScript
// lleguen exactamente a los mismos bytes:
//   - solo enteros seguros (|n| ≤ 2⁵³−1), sin decimales ni exponente;
//   - cadenas (claves y valores) solo con ASCII imprimible, sin '"' ni '\' → nunca hay escapes;
//   - claves ordenadas, sin espacios, profundidad de anidamiento ≤ MAX_DEPTH.
// Se exige que los bytes firmados YA estén en forma canónica: así se rechazan claves duplicadas,
// espacios, BOM, números ambiguos, caracteres no ASCII y cualquier diferencia entre plataformas.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type CanonicalResult = { readonly ok: true; readonly value: Json } | { readonly ok: false };

export const MAX_DEPTH = 8;

/** ASCII imprimible (0x20–0x7E) excepto comillas (0x22) y barra invertida (0x5C). */
const SAFE_STRING = /^[\x20\x21\x23-\x5B\x5D-\x7E]*$/;

export function canonicalize(value: Json, depth = 0): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(value)) throw new TypeError('solo se admiten enteros seguros');
      return Object.is(value, -0) ? '0' : String(value);
    case 'string':
      if (!SAFE_STRING.test(value)) throw new TypeError('cadena fuera del ASCII imprimible permitido');
      return `"${value}"`;
    case 'object': {
      if (depth >= MAX_DEPTH) throw new TypeError('anidamiento excesivo');
      if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v, depth + 1)).join(',')}]`;
      const keys = Object.keys(value).sort();
      return `{${keys.map((k) => `${canonicalize(k, depth + 1)}:${canonicalize(value[k] as Json, depth + 1)}`).join(',')}}`;
    }
    default:
      throw new TypeError('valor no representable en JSON');
  }
}

/** Profundidad máxima de '[' y '{' fuera de cadenas, sin recursión (evita agotar la pila). */
function nestingDepth(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x5b || c === 0x7b) {
      depth++;
      if (depth > max) max = depth;
    } else if (c === 0x5d || c === 0x7d) {
      depth--;
    }
  }
  return max;
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Devuelve el valor solo si `bytes` es exactamente su forma canónica. */
export function parseCanonicalJson(bytes: Uint8Array): CanonicalResult {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return { ok: false };
  }
  if (nestingDepth(text) > MAX_DEPTH) return { ok: false };
  let parsed: Json;
  try {
    parsed = JSON.parse(text) as Json;
  } catch {
    return { ok: false };
  }
  let canonical: string;
  try {
    canonical = canonicalize(parsed);
  } catch {
    return { ok: false };
  }
  return canonical === text ? { ok: true, value: parsed } : { ok: false };
}

export function canonicalBytes(value: Json): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
