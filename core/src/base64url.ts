// Base64url estricto (RFC 4648 §5, sin relleno). Rechaza cualquier codificación no canónica
// para que dos implementaciones nunca interpreten distinto los mismos bytes.

const ALPHABET = /^[A-Za-z0-9_-]*$/;

export function b64uEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
}

export function b64uDecode(text: string): Uint8Array | null {
  if (!ALPHABET.test(text) || text.length % 4 === 1) return null;
  const buf = Buffer.from(text, 'base64url');
  // Rechaza bits de relleno distintos de cero (p. ej. "AB" vs "AA" para el mismo byte).
  if (buf.toString('base64url') !== text) return null;
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}
