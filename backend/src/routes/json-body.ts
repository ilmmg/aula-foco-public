import type { Context } from 'hono';

/** Lee un cuerpo JSON como objeto plano; devuelve null si no es JSON válido o es null/array/primitivo. */
export async function readJsonObject(c: Context): Promise<Record<string, unknown> | null> {
  const body = await c.req.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

/** Rótulo institucional (escuela o aula): texto de 1 a 120 caracteres sin caracteres de control. */
export function parseInstitutionalName(value: unknown, fallback: string): string | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 120 || CONTROL_CHARS_RE.test(trimmed)) return null;
  return trimmed;
}
