// Secretos del servidor: AF_ENCRYPTION_KEY sella las claves privadas en la base (AES-256-GCM) y
// AF_PEPPER_KEY deriva los seudónimos de los alumnos (HMAC-SHA256). Son dos claves distintas de 32
// bytes en base64url. Fuera de desarrollo, sin ellas el servidor no arranca.
//
// Generar una clave:
//   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"

import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { b64uDecode, b64uEncode } from '../../../core/src/base64url.ts';

export interface Secrets {
  readonly encryptionKey: Buffer;
  readonly pepperKey: Buffer;
  /** true solo en modo desarrollo (`--dev`): claves fijas conocidas, nunca para datos reales. */
  readonly dev: boolean;
}

export class SecretsError extends Error {}

const KEY_BYTES = 32;

function decodeKey(name: string, value: string | undefined): Buffer {
  if (value === undefined || value.trim() === '') {
    throw new SecretsError(
      `Falta ${name}. Generar una con: node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`,
    );
  }
  const bytes = b64uDecode(value.trim());
  if (bytes === null || bytes.length !== KEY_BYTES) {
    throw new SecretsError(`${name} debe ser exactamente ${KEY_BYTES} bytes en base64url (43 caracteres)`);
  }
  return Buffer.from(bytes);
}

function devKey(label: string): Buffer {
  return createHash('sha256').update(`aulafoco-dev-only:${label}`).digest();
}

/**
 * Carga los secretos desde el entorno. En modo desarrollo, si faltan, usa claves fijas derivadas de
 * una etiqueta pública: sirven para probar, no protegen nada.
 */
export function loadSecrets(env: NodeJS.ProcessEnv, options: { dev: boolean }): Secrets {
  const hasKeys = Boolean(env.AF_ENCRYPTION_KEY) || Boolean(env.AF_PEPPER_KEY);
  if (options.dev && !hasKeys) {
    return { encryptionKey: devKey('encryption'), pepperKey: devKey('pepper'), dev: true };
  }
  const encryptionKey = decodeKey('AF_ENCRYPTION_KEY', env.AF_ENCRYPTION_KEY);
  const pepperKey = decodeKey('AF_PEPPER_KEY', env.AF_PEPPER_KEY);
  if (timingSafeEqual(encryptionKey, pepperKey)) {
    throw new SecretsError('AF_ENCRYPTION_KEY y AF_PEPPER_KEY deben ser distintas');
  }
  return { encryptionKey, pepperKey, dev: options.dev };
}

/**
 * Carga el token maestro de administración (`AF_ADMIN_TOKEN`, 32 bytes base64url distinta de las
 * otras claves). Fuera de desarrollo es obligatorio; en `--dev` es opcional, pero si viene se valida.
 */
export function loadAdminToken(env: NodeJS.ProcessEnv, options: { dev: boolean; secrets: Secrets }): string | undefined {
  const raw = env.AF_ADMIN_TOKEN;
  if (raw === undefined || raw.trim() === '') {
    if (options.dev) return undefined;
    throw new SecretsError(
      `Falta AF_ADMIN_TOKEN. Generar uno con: node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`,
    );
  }
  const trimmed = raw.trim();
  const bytes = decodeKey('AF_ADMIN_TOKEN', trimmed);
  if (timingSafeEqual(bytes, options.secrets.encryptionKey) || timingSafeEqual(bytes, options.secrets.pepperKey)) {
    throw new SecretsError('AF_ADMIN_TOKEN debe ser distinta de AF_ENCRYPTION_KEY y AF_PEPPER_KEY');
  }
  return trimmed;
}

const SEAL_PREFIX = 'v1.';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** true si el valor ya está sellado con `seal` (y no es, por ejemplo, una JWK en texto plano). */
export function isSealed(value: string): boolean {
  return value.startsWith(SEAL_PREFIX);
}

/**
 * Cifra con AES-256-GCM. `aad` ata el texto cifrado a su lugar (por ejemplo `school-key:<id>`): un
 * valor copiado a otra fila no se puede abrir.
 */
export function seal(secrets: Secrets, plaintext: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', secrets.encryptionKey, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return `${SEAL_PREFIX}${b64uEncode(iv)}.${b64uEncode(body)}`;
}

/** Descifra un valor de `seal`. Lanza si la clave, el `aad` o el contenido no corresponden. */
export function open(secrets: Secrets, sealed: string, aad: string): string {
  const parts = sealed.split('.');
  if (parts.length !== 3 || `${parts[0]}.` !== SEAL_PREFIX) throw new SecretsError('Valor sellado con formato inválido');
  const iv = b64uDecode(parts[1] as string);
  const body = b64uDecode(parts[2] as string);
  if (iv === null || iv.length !== IV_BYTES || body === null || body.length < TAG_BYTES) {
    throw new SecretsError('Valor sellado con formato inválido');
  }
  const decipher = createDecipheriv('aes-256-gcm', secrets.encryptionKey, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    throw new SecretsError('No se pudo abrir el valor sellado: clave incorrecta o dato alterado');
  }
}
