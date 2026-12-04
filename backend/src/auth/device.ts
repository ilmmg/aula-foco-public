// Credencial del dispositivo: un par P-256 generado en el teléfono (en producción, no exportable en
// Android Keystore o Secure Enclave). El servidor solo guarda la clave pública y su huella RFC 7638,
// que pasa a ser el deviceId. Un alumno tiene un dispositivo:
//
// 1. La escuela emite un ticket de un solo uso (15 min) y lo muestra como QR presencial.
// 2. El teléfono envía su clave pública y firma `af-enroll:v1:<schoolId>:<studentId>:<ticket>`
//    (prueba de que tiene la clave privada). El ticket se consume.
// 3. Cada conexión WebSocket abre con un desafío que el teléfono firma (`af-ws-auth:v1:<nonce>`).
//
// Un segundo teléfono necesita un ticket nuevo, que solo emite la escuela; al usarlo, la clave
// anterior queda revocada.

import { jwkThumbprint, parsePublicJwk } from '../../../core/src/jwk.ts';
import { ID_RE } from '../../../core/src/schema.ts';
import type { Enrollment } from '../../../core/src/types.ts';
import type { Database, StudentRecord } from '../db.ts';
import { challengeText, verifyChallengeSignature } from '../crypto/es256.ts';

const TICKET_RE = /^[A-Za-z0-9_-]{32}$/;

export type EnrollOutcome =
  | { readonly ok: true; readonly enrollment: Enrollment; readonly previousKid: string | null }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 409; readonly error: string };

export function enrollDevice(db: Database, body: Record<string, unknown>): EnrollOutcome {
  const allowed = ['deviceKey', 'proof', 'schoolId', 'studentId', 'ticket'];
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length > 0) return { ok: false, status: 400, error: `Campos no admitidos: ${extra.join(', ')}` };

  const { schoolId, studentId, ticket, proof } = body;
  if (typeof schoolId !== 'string' || !ID_RE.test(schoolId) || typeof studentId !== 'string' || !ID_RE.test(studentId)) {
    return { ok: false, status: 400, error: 'schoolId o studentId inválido' };
  }
  if (typeof ticket !== 'string' || !TICKET_RE.test(ticket)) return { ok: false, status: 400, error: 'ticket inválido' };
  const deviceKey = parsePublicJwk(body.deviceKey);
  if (!deviceKey) return { ok: false, status: 400, error: 'deviceKey inválida (EC P-256 pública)' };
  if (typeof proof !== 'string' || !verifyChallengeSignature(deviceKey, challengeText.enroll(schoolId, studentId, ticket), proof)) {
    return { ok: false, status: 403, error: 'La prueba de posesión de la clave no es válida' };
  }

  const school = db.getSchool(schoolId);
  if (!school) return { ok: false, status: 404, error: `Escuela no encontrada: ${schoolId}` };

  const deviceId = jwkThumbprint(deviceKey);
  const result = db.enrollDevice(schoolId, studentId, ticket, deviceId, deviceKey);
  if (!result.ok) {
    return result.error === 'TICKET_INVALID'
      ? { ok: false, status: 403, error: 'Ticket inválido, vencido o ya usado: pedir un QR nuevo a la escuela' }
      : { ok: false, status: 409, error: 'Esa clave de dispositivo ya está enrolada para otro alumno' };
  }
  return {
    ok: true,
    previousKid: result.previousKid,
    enrollment: {
      deviceId,
      studentId,
      schoolId,
      schoolKey: school.schoolKeyRecord.publicJwk,
      timeKey: school.timeKeyRecord.publicJwk,
    },
  };
}

/** Verifica la respuesta al desafío del WebSocket. Devuelve el alumno o null. */
export function verifyDeviceAuth(db: Database, nonce: string, deviceId: string, sig: string): StudentRecord | null {
  const student = db.getStudentByDeviceKid(deviceId);
  if (!student || !student.deviceKey) return null;
  return verifyChallengeSignature(student.deviceKey, challengeText.ws(nonce), sig) ? student : null;
}
