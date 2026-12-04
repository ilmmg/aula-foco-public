// QR de enrolamiento presencial que muestra la escuela: {v:1, schoolId, studentId, ticket, url?}.
// El ticket es de un solo uso y vence a los 15 minutos; url es la dirección del servidor escolar
// (la agrega el portal web). Sin dependencias de React Native: se prueba con node --test.

export interface EnrollmentQr {
  readonly schoolId: string;
  readonly studentId: string;
  readonly ticket: string;
  readonly url: string | null;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TICKET_RE = /^[A-Za-z0-9_-]{32}$/;
const URL_RE = /^https?:\/\/[^\s/?#]+(?::\d+)?(\/[^\s?#]*)?$/;

export class QrError extends Error {}

export function parseEnrollmentQr(text: string): EnrollmentQr {
  let data: unknown;
  try {
    data = JSON.parse(text.trim());
  } catch {
    throw new QrError('El código no es un QR de Aula Foco.');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new QrError('El código no es un QR de Aula Foco.');
  const d = data as Record<string, unknown>;
  if (d.v !== 1) throw new QrError('Versión de QR no soportada: actualizá la app.');
  const { schoolId, studentId, ticket, url } = d;
  if (typeof schoolId !== 'string' || !ID_RE.test(schoolId)) throw new QrError('QR inválido: escuela.');
  if (typeof studentId !== 'string' || !ID_RE.test(studentId)) throw new QrError('QR inválido: alumno.');
  if (typeof ticket !== 'string' || !TICKET_RE.test(ticket)) throw new QrError('QR inválido: ticket.');
  if (url !== undefined && (typeof url !== 'string' || !URL_RE.test(url))) throw new QrError('QR inválido: dirección del servidor.');
  return { schoolId, studentId, ticket, url: typeof url === 'string' ? url.replace(/\/+$/, '') : null };
}
