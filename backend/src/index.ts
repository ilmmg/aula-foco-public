import { randomUUID, createPrivateKey, createPublicKey, createHash, sign } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';

type JsonObject = Record<string, unknown>;

const port = Number.parseInt(process.env.PORT ?? '8787', 10);
const databasePath = resolve(process.env.DATABASE_PATH ?? './data/aula-foco.sqlite');
const timePrivateKeyPath = process.env.TIME_PRIVATE_KEY_PATH
  ? resolve(process.env.TIME_PRIVATE_KEY_PATH)
  : null;

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('PORT debe ser un entero entre 1 y 65535');
}

mkdirSync(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    sender_kid TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_created_at_idx ON messages (created_at);
  CREATE TABLE IF NOT EXISTS acknowledgements (
    message_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, device_id),
    FOREIGN KEY (message_id) REFERENCES messages (id) ON DELETE CASCADE
  );
`);

const insertMessage = db.prepare(`
  INSERT INTO messages (id, token, type, sender_kid, created_at)
  VALUES (@id, @token, @type, @senderKid, @createdAt)
`);
const selectMessages = db.prepare(`
  SELECT id, token, type, sender_kid AS senderKid, created_at AS createdAt
  FROM messages
  WHERE created_at > @after
  ORDER BY created_at ASC
  LIMIT @limit
`);
const insertAcknowledgement = db.prepare(`
  INSERT INTO acknowledgements (message_id, device_id, received_at)
  VALUES (@messageId, @deviceId, @receivedAt)
  ON CONFLICT(message_id, device_id) DO UPDATE SET received_at = excluded.received_at
`);
const selectMessage = db.prepare(`
  SELECT id, token, type, sender_kid AS senderKid, created_at AS createdAt
  FROM messages
  WHERE id = ?
`);

function jsonError(message: string, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeBase64Url(value: string): string {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function parseTokenMetadata(token: string): { type: string; senderKid: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) return null;
  try {
    const header = JSON.parse(decodeBase64Url(parts[0])) as unknown;
    const payload = JSON.parse(decodeBase64Url(parts[1])) as unknown;
    if (!isObject(header) || !isObject(payload)) return null;
    if (typeof header.typ !== 'string' || typeof header.kid !== 'string') return null;
    return { type: header.typ, senderKid: header.kid };
  } catch {
    return null;
  }
}

function compactJws(header: JsonObject, payload: JsonObject, privateKeyPem: string): string {
  const encode = (value: JsonObject) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signer = createPrivateKey(privateKeyPem);
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: signer,
    dsaEncoding: 'ieee-p1363',
  }) as Buffer;
  return `${signingInput}.${signature.toString('base64url')}`;
}

function loadTimeKey(): { privateKeyPem: string; kid: string } {
  if (!timePrivateKeyPath) {
    throw new Error('TIME_PRIVATE_KEY_PATH no está configurada');
  }
  const privateKeyPem = readFileSync(timePrivateKeyPath, 'utf8');
  const publicKey = createPublicKey(privateKeyPem).export({ format: 'jwk' }) as {
    kty: string;
    crv: string;
    x: string;
    y: string;
  };
  const canonical = JSON.stringify({ crv: publicKey.crv, kty: publicKey.kty, x: publicKey.x, y: publicKey.y });
  const kid = createHash('sha256').update(canonical).digest().toString('base64url');
  return { privateKeyPem, kid };
}

const app = new Hono();

app.get('/health', (c) =>
  c.json({
    ok: true,
    service: 'aula-foco-backend',
    time: Date.now(),
    signingConfigured: timePrivateKeyPath !== null,
  }),
);

app.post('/v1/time', async (c) => {
  let body: unknown = {};
  try {
    body = await c.req.json();
  } catch {
    return jsonError('El cuerpo debe ser JSON válido');
  }
  if (!isObject(body) || (body.nonce !== undefined && typeof body.nonce !== 'string')) {
    return jsonError('nonce debe ser una cadena cuando se incluye');
  }
  let key: { privateKeyPem: string; kid: string };
  try {
    key = loadTimeKey();
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'No se pudo cargar la clave de tiempo', 503);
  }
  const payload: JsonObject = { v: 1, t: Date.now() };
  if (typeof body.nonce === 'string') payload.nonce = body.nonce;
  const token = compactJws({ alg: 'ES256', kid: key.kid, typ: 'af-time+jws' }, payload, key.privateKeyPem);
  return c.json({ token });
});

app.post('/v1/messages', async (c) => {
  const body = await c.req.text();
  if (body.length === 0 || body.length > 256_000) return jsonError('token vacío o demasiado grande');
  const metadata = parseTokenMetadata(body);
  if (!metadata) return jsonError('token JWS inválido');
  const id = randomUUID();
  try {
    insertMessage.run({
      id,
      token: body,
      type: metadata.type,
      senderKid: metadata.senderKid,
      createdAt: Date.now(),
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) {
      return c.json({ accepted: true, duplicate: true });
    }
    throw error;
  }
  return c.json({ accepted: true, id }, 201);
});

app.get('/v1/messages', (c) => {
  const after = Number.parseInt(c.req.query('after') ?? '0', 10);
  const limit = Math.min(Number.parseInt(c.req.query('limit') ?? '100', 10), 500);
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    return jsonError('after y limit deben ser enteros válidos');
  }
  return c.json({ messages: selectMessages.all({ after, limit }) });
});

app.post('/v1/messages/:id/ack', async (c) => {
  const messageId = c.req.param('id');
  if (!selectMessage.get(messageId)) return jsonError('mensaje inexistente', 404);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return jsonError('El cuerpo debe ser JSON válido');
  }
  if (!isObject(body) || typeof body.deviceId !== 'string' || body.deviceId.length === 0) {
    return jsonError('deviceId es obligatorio');
  }
  insertAcknowledgement.run({ messageId, deviceId: body.deviceId, receivedAt: Date.now() });
  return c.json({ acknowledged: true });
});

serve({ fetch: app.fetch, port });
console.log(`Aula Foco backend escuchando en http://localhost:${port}`);
