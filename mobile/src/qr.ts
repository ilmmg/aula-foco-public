// QR de enrolamiento presencial que muestra la escuela: {v:1, schoolId, studentId, ticket, url?}.
// El ticket es de un solo uso y vence a los 15 minutos; url es la dirección del servidor escolar
// (la agrega el portal web). Sin dependencias de React Native: se prueba con node --test.

export interface EnrollmentQr {
  readonly schoolId: string;
  readonly studentId: string;
  readonly ticket: string;
  readonly url: string | null;
}

export interface ResolvedEnrollment {
  readonly schoolId: string;
  readonly studentId: string;
  readonly ticket: string;
  readonly serverUrl: string;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TICKET_RE = /^[A-Za-z0-9_-]{32}$/;
const URL_RE = /^https?:\/\/[^\s/?#]+(?::\d+)?(\/[^\s?#]*)?$/;

export class QrError extends Error {}

export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new QrError('Falta la dirección del servidor escolar.');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new QrError('La dirección del servidor debe empezar con http:// o https://.');
  }
  const normalized = trimmed.replace(/^(https?):\/\//i, (_, scheme: string) => `${scheme.toLowerCase()}://`);
  if (!URL_RE.test(normalized)) {
    throw new QrError('La dirección del servidor no es válida. Revisá que no tenga espacios ni símbolos extra.');
  }
  return normalized.replace(/\/+$/, '');
}

export function parseEnrollmentQr(text: string): EnrollmentQr {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new QrError('Pegá o escaneá primero el código QR de la escuela.');
  }
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    throw new QrError('El código no es un QR de Aula Foco.');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new QrError('El código no es un QR de Aula Foco.');
  }
  const d = data as Record<string, unknown>;
  if (d.v !== 1) throw new QrError('Versión de QR no soportada: actualizá la app.');
  const { schoolId, studentId, ticket, url } = d;
  if (typeof schoolId !== 'string' || !ID_RE.test(schoolId)) throw new QrError('QR inválido: escuela.');
  if (typeof studentId !== 'string' || !ID_RE.test(studentId)) throw new QrError('QR inválido: alumno.');
  if (typeof ticket !== 'string' || !TICKET_RE.test(ticket)) throw new QrError('QR inválido: ticket.');
  if (url !== undefined && (typeof url !== 'string' || !URL_RE.test(url))) {
    throw new QrError('QR inválido: dirección del servidor.');
  }
  return {
    schoolId,
    studentId,
    ticket,
    url: typeof url === 'string' ? url.replace(/\/+$/, '') : null,
  };
}

export function resolveEnrollmentInput(qrText: string, manualServerUrl: string): ResolvedEnrollment {
  const qr = parseEnrollmentQr(qrText);
  const serverUrl = qr.url ?? normalizeServerUrl(manualServerUrl);
  return {
    schoolId: qr.schoolId,
    studentId: qr.studentId,
    ticket: qr.ticket,
    serverUrl,
  };
}

/** Detecta sin lanzar si el texto pegado es un QR válido y si ya incluye la URL del servidor. */
export function inspectEnrollmentDraft(qrText: string): { valid: boolean; hasUrl: boolean; url: string | null } {
  if (!qrText.trim()) return { valid: false, hasUrl: false, url: null };
  try {
    const qr = parseEnrollmentQr(qrText);
    return { valid: true, hasUrl: qr.url !== null, url: qr.url };
  } catch {
    return { valid: false, hasUrl: false, url: null };
  }
}

/** Devuelve true si la URL usa HTTP sin cifrar (sin distinguir mayúsculas/minúsculas). */
export function isCleartextUrl(url: string): boolean {
  return /^http:\/\//i.test(url.trim());
}
