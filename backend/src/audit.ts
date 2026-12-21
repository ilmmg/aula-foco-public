// Auditoría encadenada por hash SHA-256. Nunca guarda tokens, secretos ni datos personales:
// solo hashes de payloads canónicos, metadatos mínimos del actor y la cadena prev_hash → entry_hash.

import { createHash } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);

export interface AuditEntry {
  readonly seq: number;
  readonly schoolId: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly action: string;
  readonly targetId: string | null;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly entryHash: string;
  readonly createdAt: number;
}

export interface AuditInput {
  readonly schoolId: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly action: string;
  readonly targetId?: string | null;
  readonly payload?: unknown;
  readonly createdAt?: number;
}

export interface AuditHashFields {
  readonly seq: number;
  readonly schoolId: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly action: string;
  readonly targetId: string | null;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly createdAt: number;
}

export interface AuditVerification {
  readonly valid: boolean;
  readonly total: number;
  readonly brokenAtSeq: number | null;
}

/** Serialización JSON determinística con claves ordenadas (admite Unicode para rótulos internos). */
function canonicalStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(record[k])}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

/** Hash SHA-256 en hexadecimal de la representación JSON canónica del payload. */
export function hashPayload(payload: unknown): string {
  return createHash('sha256').update(canonicalStringify(payload), 'utf8').digest('hex');
}

/** Calcula el hash de una entrada de auditoría encadenándola con prevHash. */
export function computeAuditEntryHash(entry: AuditHashFields): string {
  return hashPayload({
    seq: entry.seq,
    schoolId: entry.schoolId,
    actorRole: entry.actorRole,
    actorId: entry.actorId,
    action: entry.action,
    targetId: entry.targetId,
    payloadHash: entry.payloadHash,
    prevHash: entry.prevHash,
    createdAt: entry.createdAt,
  });
}
