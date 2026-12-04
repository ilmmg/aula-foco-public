// Seudónimo del alumno: studentId = "s" + base64url(HMAC-SHA256(pepper, schoolId ‖ 0x00 ‖ idInterno)),
// recortado a 22 caracteres (132 bits). El ID interno de la escuela (legajo, DNI, número de lista) se
// usa para calcularlo y se descarta: el servidor nunca lo guarda. La misma escuela y el mismo ID
// interno dan siempre el mismo seudónimo; sin AF_PEPPER_KEY no se puede revertir ni recalcular.

import { createHmac } from 'node:crypto';
import type { Secrets } from './secrets.ts';

export const PSEUDONYM_RE = /^s[A-Za-z0-9_-]{22}$/;

export function studentPseudonym(secrets: Secrets, schoolId: string, internalId: string): string {
  const mac = createHmac('sha256', secrets.pepperKey).update(`${schoolId}\u0000${internalId}`, 'utf8').digest('base64url');
  return `s${mac.slice(0, 22)}`;
}
