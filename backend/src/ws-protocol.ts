// Protocolo WebSocket cerrado y mínimo entre el teléfono y el servidor.
//
// Servidor → teléfono: challenge, sync, token, pong.
// Teléfono → servidor: auth, ack, ping. Nada más.
//
// Cada mensaje del teléfono es texto JSON de a lo sumo 1 KB con exactamente las claves de su tipo y
// valores de un conjunto cerrado. No hay campos libres: el canal no puede transportar capturas,
// teclas, archivos ni ningún otro dato del alumno. Cualquier mensaje fuera del esquema cierra la
// conexión con el código 4002.

import { MAX_COUNTER } from '../../core/src/schema.ts';
import type { DecisionReason, TimeQuality } from '../../core/src/types.ts';
import { SIGNATURE_RE } from './crypto/es256.ts';

export const MAX_CLIENT_MESSAGE_BYTES = 1024;

/** Códigos de cierre propios (rango 4000–4999 reservado a aplicaciones). */
export const CLOSE = {
  AUTH_FAILED: 4001,
  PROTOCOL_VIOLATION: 4002,
  AUTH_TIMEOUT: 4003,
  DEVICE_REVOKED: 4004,
  REPLACED: 4005,
  RATE_LIMITED: 4008,
} as const;

const DECISION_REASONS: readonly DecisionReason[] = [
  'LOCKED',
  'NO_TRUSTED_TIME',
  'NO_SESSION',
  'SESSION_PENDING',
  'SESSION_EXPIRED',
  'NO_GUARDIAN_ROSTER',
  'NO_AUTHORIZATION',
  'REVOKED_BY_GUARDIAN',
  'OUTSIDE_AUTHORIZED_WINDOW',
];

/** Motivos de plataforma: la protección del teléfono no puede aplicarse. */
export const PLATFORM_REASONS = ['ACCESSIBILITY_OFF', 'PLATFORM_AUTH_REVOKED', 'PROTECTION_DISABLED'] as const;

export type AckReason = DecisionReason | (typeof PLATFORM_REASONS)[number];
export const ACK_REASONS: readonly AckReason[] = [...DECISION_REASONS, ...PLATFORM_REASONS];

export const TIME_QUALITIES: readonly TimeQuality[] = ['synced', 'lower-bound', 'wall-corroborated', 'degraded', 'none'];

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{43}$/;

export type ClientMessage =
  | { readonly type: 'auth'; readonly deviceId: string; readonly sig: string }
  | { readonly type: 'ack'; readonly locked: boolean; readonly reason: AckReason; readonly lockedUntil: number | null; readonly quality: TimeQuality }
  | { readonly type: 'ping' };

export type ParseResult = { readonly ok: true; readonly value: ClientMessage } | { readonly ok: false; readonly error: string };

const KEYS: Record<ClientMessage['type'], readonly string[]> = {
  auth: ['deviceId', 'sig', 'type'],
  ack: ['locked', 'lockedUntil', 'quality', 'reason', 'type'],
  ping: ['type'],
};

function fail(error: string): ParseResult {
  return { ok: false, error };
}

export function parseClientMessage(data: unknown, isBinary: boolean): ParseResult {
  if (isBinary) return fail('mensaje binario');
  const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : null;
  if (text === null) return fail('tipo de dato no soportado');
  if (Buffer.byteLength(text, 'utf8') > MAX_CLIENT_MESSAGE_BYTES) return fail('mensaje de más de 1 KB');
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return fail('JSON inválido');
  }
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return fail('se esperaba un objeto');
  const record = msg as Record<string, unknown>;
  const type = record.type;
  if (type !== 'auth' && type !== 'ack' && type !== 'ping') return fail('tipo de mensaje desconocido');
  const keys = Object.keys(record).sort();
  const expected = KEYS[type];
  if (keys.length !== expected.length || keys.some((k, i) => k !== expected[i])) return fail(`claves inválidas para ${type}`);

  if (type === 'ping') return { ok: true, value: { type } };

  if (type === 'auth') {
    const { deviceId, sig } = record;
    if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) return fail('deviceId inválido');
    if (typeof sig !== 'string' || !SIGNATURE_RE.test(sig)) return fail('firma inválida');
    return { ok: true, value: { type, deviceId, sig } };
  }

  const { locked, reason, lockedUntil, quality } = record;
  if (typeof locked !== 'boolean') return fail('locked inválido');
  if (typeof reason !== 'string' || !(ACK_REASONS as readonly string[]).includes(reason)) return fail('reason inválido');
  if (typeof quality !== 'string' || !(TIME_QUALITIES as readonly string[]).includes(quality)) return fail('quality inválido');
  if (lockedUntil !== null && !(Number.isSafeInteger(lockedUntil) && (lockedUntil as number) >= 0 && (lockedUntil as number) <= MAX_COUNTER)) {
    return fail('lockedUntil inválido');
  }
  // Coherencia con decide(): bloqueado si y solo si el motivo es LOCKED, y solo entonces hay hora de fin.
  if (locked !== (reason === 'LOCKED')) return fail('locked no coincide con reason');
  if (locked !== (lockedUntil !== null)) return fail('lockedUntil no coincide con locked');
  return {
    ok: true,
    value: { type, locked, reason: reason as AckReason, lockedUntil: lockedUntil as number | null, quality: quality as TimeQuality },
  };
}

export type ServerMessage =
  | { readonly type: 'challenge'; readonly v: 1; readonly nonce: string }
  | { readonly type: 'sync'; readonly tokens: readonly string[] }
  | { readonly type: 'token'; readonly token: string }
  | { readonly type: 'pong'; readonly t: number };

export function encodeServerMessage(message: ServerMessage): string {
  return JSON.stringify(message);
}
