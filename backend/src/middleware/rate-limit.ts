// Límite de peticiones con cubeta de tokens, en memoria. Sirve para un solo proceso (el despliegue
// del MVP); con varios procesos haría falta un almacén compartido.

import type { Context, MiddlewareHandler } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';

export interface BucketOptions {
  /** Ráfaga máxima. */
  readonly capacity: number;
  /** Tokens que se reponen por segundo. */
  readonly refillPerSecond: number;
}

const MAX_BUCKETS = 50_000;

export class TokenBuckets {
  private buckets = new Map<string, { tokens: number; last: number }>();
  private readonly options: BucketOptions;
  private readonly now: () => number;

  constructor(options: BucketOptions, now: () => number = Date.now) {
    this.options = options;
    this.now = now;
  }

  /** Consume un token de `key`. Devuelve false si la cubeta está vacía. */
  take(key: string): boolean {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= MAX_BUCKETS) this.prune(now);
      bucket = { tokens: this.options.capacity, last: now };
      this.buckets.set(key, bucket);
    }
    const elapsed = Math.max(0, now - bucket.last) / 1000;
    bucket.tokens = Math.min(this.options.capacity, bucket.tokens + elapsed * this.options.refillPerSecond);
    bucket.last = now;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  /** Descarta las cubetas que ya se llenaron: equivalen a una nueva. */
  private prune(now: number) {
    for (const [key, bucket] of this.buckets) {
      const full = bucket.tokens + ((now - bucket.last) / 1000) * this.options.refillPerSecond >= this.options.capacity;
      if (full) this.buckets.delete(key);
    }
    if (this.buckets.size >= MAX_BUCKETS) this.buckets.clear();
  }
}

/** IP del cliente. Lee la primera IP de X-Forwarded-For solo cuando trustProxy es true. */
export function clientIp(c: Context, trustProxy = false): string {
  if (trustProxy) {
    const forwarded = c.req.header('X-Forwarded-For');
    const first = forwarded?.split(',')[0]?.trim();
    if (first) return first;
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function rateLimit(name: string, options: BucketOptions, keyOf: (c: Context) => string = clientIp): MiddlewareHandler {
  const buckets = new TokenBuckets(options);
  return async (c, next) => {
    if (!buckets.take(`${name}:${keyOf(c)}`)) {
      c.header('Retry-After', String(Math.ceil(1 / options.refillPerSecond)));
      return c.json({ ok: false, error: 'Demasiadas peticiones' }, 429);
    }
    await next();
  };
}
