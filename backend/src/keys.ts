import {
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';
import { jwkThumbprint, parsePublicJwk } from '../../core/src/jwk.ts';
import { signJws } from '../../core/src/jws.ts';
import type { Json } from '../../core/src/canonical-json.ts';
import type {
  ClassroomRosterPayload,
  EcPublicJwk,
  GuardianRosterPayload,
  TimePayload,
} from '../../core/src/types.ts';

export interface KeyPairRecord {
  readonly privateKey: KeyObject;
  readonly publicJwk: EcPublicJwk;
  readonly kid: string;
  readonly privateJwkJson: string;
  readonly publicJwkJson: string;
}

export function generateP256KeyPair(): KeyPairRecord {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const privJwk = privateKey.export({ format: 'jwk' });
  const pubJwk = publicKey.export({ format: 'jwk' });

  const parsedPub = parsePublicJwk(pubJwk);
  if (!parsedPub) {
    throw new Error('No se pudo parsear la clave pública generada');
  }

  const kid = jwkThumbprint(parsedPub);
  return {
    privateKey,
    publicJwk: parsedPub,
    kid,
    privateJwkJson: JSON.stringify(privJwk),
    publicJwkJson: JSON.stringify(parsedPub),
  };
}

export function loadP256KeyPair(privateJwkJson: string): KeyPairRecord {
  const privJwk = JSON.parse(privateJwkJson);
  const privateKey = createPrivateKey({
    key: privJwk,
    format: 'jwk',
  });
  const pubJwk: EcPublicJwk = {
    kty: 'EC',
    crv: 'P-256',
    x: privJwk.x,
    y: privJwk.y,
  };
  const parsedPub = parsePublicJwk(pubJwk);
  if (!parsedPub) {
    throw new Error('Clave pública inválida en la clave cargada');
  }
  const kid = jwkThumbprint(parsedPub);
  return {
    privateKey,
    publicJwk: parsedPub,
    kid,
    privateJwkJson,
    publicJwkJson: JSON.stringify(parsedPub),
  };
}

export function signTimeAttestation(
  key: KeyPairRecord,
  t: number,
  nonce?: string,
): string {
  const payload: TimePayload = {
    v: 1,
    t,
    ...(nonce ? { nonce } : {}),
  };
  return signJws('af-time+jws', key.kid, payload as unknown as Json, key.privateKey);
}

export function signGuardianRoster(
  key: KeyPairRecord,
  payload: GuardianRosterPayload,
): string {
  return signJws('af-guardians+jws', key.kid, payload as unknown as Json, key.privateKey);
}

export function signClassroomRoster(
  key: KeyPairRecord,
  payload: ClassroomRosterPayload,
): string {
  return signJws('af-classroom+jws', key.kid, payload as unknown as Json, key.privateKey);
}
