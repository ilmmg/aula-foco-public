import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { WebSocket } from 'ws';
import { jwkThumbprint, parsePublicJwk } from '../../core/src/jwk.ts';
import { b64uEncode } from '../../core/src/base64url.ts';
import type { EcPublicJwk } from '../../core/src/types.ts';
import { loadSecrets, type Secrets } from '../src/crypto/secrets.ts';

export function testSecrets(): Secrets {
  return loadSecrets(
    { AF_ENCRYPTION_KEY: randomBytes(32).toString('base64url'), AF_PEPPER_KEY: randomBytes(32).toString('base64url') },
    { dev: false },
  );
}

export interface TestKey {
  readonly privateKey: KeyObject;
  readonly pub: EcPublicJwk;
  readonly kid: string;
}

export function createTestKey(): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = parsePublicJwk(publicKey.export({ format: 'jwk' }))!;
  return { privateKey, pub, kid: jwkThumbprint(pub) };
}

/** Firma ES256 r||s en base64url de un texto de desafío. */
export function signText(key: TestKey, text: string): string {
  return b64uEncode(new Uint8Array(sign('sha256', Buffer.from(text, 'utf8'), { key: key.privateKey, dsaEncoding: 'ieee-p1363' })));
}

/** Cliente WebSocket de prueba que guarda los mensajes y el cierre. */
export class TestSocket {
  readonly ws: WebSocket;
  readonly messages: any[] = [];
  closed: { code: number; reason: string } | null = null;
  private waiters: Array<() => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data) => {
      this.messages.push(JSON.parse(data.toString()));
      this.notify();
    });
    this.ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.notify();
    });
    this.ws.on('error', () => {});
  }

  private notify() {
    for (const w of this.waiters.splice(0)) w();
  }

  async until<T>(check: () => T | null | undefined | false, timeoutMs = 3000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = check();
      if (value) return value;
      if (Date.now() > deadline) throw new Error('Tiempo de espera agotado en TestSocket');
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 50);
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  message(type: string) {
    return this.until(() => this.messages.find((m) => m.type === type));
  }

  closedWith() {
    return this.until(() => this.closed);
  }

  send(value: unknown) {
    this.ws.send(typeof value === 'string' ? value : JSON.stringify(value));
  }
}
