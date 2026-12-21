// Prueba de carga WebSocket para Aula Foco: enrola N dispositivos ES256, los conecta por /ws,
// envía un comando `lock` firmado por el docente y mide latencias p50/p95 y acuses recibidos.
//
// Uso:
//   node scripts/load-test.mjs --devices 1000
//   node scripts/load-test.mjs --devices 100 --url http://127.0.0.1:3100

import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { b64uEncode } from '../core/src/base64url.ts';
import { jwkThumbprint, parsePublicJwk } from '../core/src/jwk.ts';
import { signJws } from '../core/src/jws.ts';
import { startServer } from '../backend/src/app.ts';
import { challengeText } from '../backend/src/crypto/es256.ts';
import { loadSecrets } from '../backend/src/crypto/secrets.ts';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { WebSocket } = require('ws');

const MAX_CLASSROOM_STUDENTS = 1000;
const CONNECT_BATCH_SIZE = 100;

function createKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = parsePublicJwk(publicKey.export({ format: 'jwk' }));
  if (!pub) throw new Error('No se pudo exportar JWK pública');
  return { privateKey, pub, kid: jwkThumbprint(pub) };
}

function signText(key, text) {
  return b64uEncode(new Uint8Array(sign('sha256', Buffer.from(text, 'utf8'), { key: key.privateKey, dsaEncoding: 'ieee-p1363' })));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function forwardedIp(index) {
  const a = 10;
  const b = Math.floor(index / 65536) % 256;
  const c = Math.floor(index / 256) % 256;
  const d = (index % 254) + 1;
  return `${a}.${b}.${c}.${d}`;
}

async function httpJson(url, method, body, token, headers = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`${method} ${url} falló con ${res.status}: ${JSON.stringify(json)}`);
  }
  return json;
}

function connectDevice(wsUrl, device, index, onToken) {
  return new Promise((resolveConn, rejectConn) => {
    let settled = false;
    const ws = new WebSocket(wsUrl, {
      headers: { 'X-Forwarded-For': forwardedIp(index) },
    });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ws.terminate();
        rejectConn(new Error(`Timeout autenticando dispositivo ${index}`));
      }
    }, 15_000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'challenge') {
        ws.send(
          JSON.stringify({
            type: 'auth',
            deviceId: device.key.kid,
            sig: signText(device.key, challengeText.ws(msg.nonce)),
          }),
        );
      } else if (msg.type === 'sync') {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolveConn(ws);
        }
      } else if (msg.type === 'token') {
        onToken(msg.token, ws);
      }
    });
    ws.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectConn(err);
      }
    });
    ws.on('close', (code, reason) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectConn(new Error(`WS cerrado prematuramente (${code}): ${reason.toString()}`));
      }
    });
  });
}

async function loginTeacher(baseUrl, schoolId, classroomId, tid, teacherKey) {
  const ch = await httpJson(`${baseUrl}/api/auth/challenge`, 'POST', {}, undefined, { 'X-Forwarded-For': '192.0.2.1' });
  const login = await httpJson(
    `${baseUrl}/api/auth/login`,
    'POST',
    {
      challengeId: ch.challengeId,
      role: 'teacher',
      schoolId,
      scopeId: classroomId,
      subjectId: tid,
      sig: signText(teacherKey, challengeText.operator(ch.nonce, 'teacher', schoolId, classroomId, tid)),
    },
    undefined,
    { 'X-Forwarded-For': '192.0.2.1' },
  );
  return login.token;
}

export async function runLoadTest({ devices = 100, port = 0, url } = {}) {
  if (!Number.isInteger(devices) || devices < 1) {
    throw new Error('devices debe ser un entero positivo');
  }

  let server = null;
  const schoolId = `esc-load-${randomBytes(3).toString('hex')}`;
  const teacherKey = createKey();
  const tid = 'doc-load';
  const adminToken = process.env.AF_ADMIN_TOKEN;
  const classroomCount = Math.ceil(devices / MAX_CLASSROOM_STUDENTS);
  const classroomIds = Array.from({ length: classroomCount }, (_, i) => `aula-load-${i}`);
  const enrolled = [];
  const sockets = [];

  try {
    let baseUrl;
    if (url) {
      baseUrl = url.replace(/\/+$/, '');
      await httpJson(`${baseUrl}/api/schools`, 'POST', { id: schoolId, name: 'Escuela Load Test' }, adminToken);
      for (const classroomId of classroomIds) {
        await httpJson(`${baseUrl}/api/schools/${schoolId}/classrooms`, 'POST', { classroomId, name: classroomId }, adminToken);
        await httpJson(
          `${baseUrl}/api/schools/${schoolId}/classrooms/${classroomId}/teachers`,
          'POST',
          { tid, publicJwk: teacherKey.pub },
          adminToken,
        );
      }
      for (let i = 0; i < devices; i++) {
        const classroomId = classroomIds[Math.floor(i / MAX_CLASSROOM_STUDENTS)];
        const studentRes = await httpJson(
          `${baseUrl}/api/schools/${schoolId}/students`,
          'POST',
          { internalId: `load-${i}` },
          adminToken,
        );
        const studentId = studentRes.studentId;
        const ticketRes = await httpJson(
          `${baseUrl}/api/schools/${schoolId}/students/${studentId}/enrollment-tickets`,
          'POST',
          {},
          adminToken,
        );
        const key = createKey();
        await httpJson(`${baseUrl}/api/enroll`, 'POST', {
          schoolId,
          studentId,
          ticket: ticketRes.ticket,
          deviceKey: key.pub,
          proof: signText(key, challengeText.enroll(schoolId, studentId, ticketRes.ticket)),
        });
        await httpJson(
          `${baseUrl}/api/schools/${schoolId}/classrooms/${classroomId}/students`,
          'POST',
          { studentId },
          adminToken,
        );
        enrolled.push({ studentId, classroomId, key });
      }
    } else {
      const secrets = loadSecrets(
        {
          AF_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
          AF_PEPPER_KEY: randomBytes(32).toString('base64url'),
        },
        { dev: false },
      );
      server = await startServer({
        secrets,
        dbPath: ':memory:',
        port,
        trustProxy: true,
        adminAuth: { required: false },
      });
      baseUrl = `http://127.0.0.1:${server.port}`;
      const db = server.ctx.db;
      db.createSchool(schoolId, 'Escuela Load Test');
      for (const classroomId of classroomIds) {
        db.createClassroom(schoolId, classroomId, classroomId);
        db.addClassroomTeacher(schoolId, classroomId, tid, teacherKey.pub);
      }
      for (let i = 0; i < devices; i++) {
        const classroomId = classroomIds[Math.floor(i / MAX_CLASSROOM_STUDENTS)];
        const { studentId } = db.createStudent(schoolId, `load-${i}`);
        const { ticket } = db.issueEnrollmentTicket(schoolId, studentId);
        const key = createKey();
        const res = db.enrollDevice(schoolId, studentId, ticket, key.kid, key.pub);
        if (!res.ok) throw new Error(`No se pudo enrolar dispositivo ${i}: ${res.error}`);
        db.addClassroomStudent(schoolId, classroomId, studentId);
        enrolled.push({ studentId, classroomId, key });
      }
    }

    const wsUrl = baseUrl.replace(/^http/i, 'ws') + '/ws';
    const latencies = [];
    const received = new Set();
    let broadcastStart = 0;
    let lockExp = 0;
    let resolveAllTokens;
    const allTokensPromise = new Promise((res) => {
      resolveAllTokens = res;
    });

    const connectStart = performance.now();
    for (let offset = 0; offset < enrolled.length; offset += CONNECT_BATCH_SIZE) {
      const batch = enrolled.slice(offset, offset + CONNECT_BATCH_SIZE);
      const batchSockets = await Promise.all(
        batch.map((device, j) => {
          const idx = offset + j;
          return connectDevice(wsUrl, device, idx, (_token, ws) => {
            if (broadcastStart > 0 && !received.has(idx)) {
              received.add(idx);
              latencies.push(performance.now() - broadcastStart);
              ws.send(
                JSON.stringify({
                  type: 'ack',
                  locked: true,
                  reason: 'LOCKED',
                  lockedUntil: lockExp,
                  quality: 'synced',
                }),
              );
              if (received.size === devices) resolveAllTokens();
            }
          });
        }),
      );
      sockets.push(...batchSockets);
    }
    const connectMs = Math.round((performance.now() - connectStart) * 100) / 100;

    const teacherTokens = new Map();
    for (const classroomId of classroomIds) {
      teacherTokens.set(classroomId, await loginTeacher(baseUrl, schoolId, classroomId, tid, teacherKey));
    }

    const now = Date.now();
    lockExp = now + 3_600_000;
    broadcastStart = performance.now();

    for (let c = 0; c < classroomIds.length; c++) {
      const classroomId = classroomIds[c];
      const lockToken = signJws(
        'af-cmd+jws',
        teacherKey.kid,
        {
          v: 1,
          cmdId: `cmd-load-${c}-${randomBytes(4).toString('hex')}`,
          schoolId,
          classroomId,
          tid,
          action: 'lock',
          sessionId: `ses-load-${c}`,
          iat: now,
          exp: lockExp,
        },
        teacherKey.privateKey,
      );
      await httpJson(`${baseUrl}/api/commands`, 'POST', { token: lockToken }, teacherTokens.get(classroomId), {
        'X-Forwarded-For': `192.0.2.${c + 10}`,
      });
    }

    await Promise.race([
      allTokensPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout esperando tokens (${received.size}/${devices})`)), 15_000)),
    ]);

    let acksReceived = 0;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      let count = 0;
      if (server) {
        for (const classroomId of classroomIds) {
          for (const ack of server.ctx.db.getClassroomAcks(schoolId, classroomId)) {
            if (ack.locked === true && ack.reason === 'LOCKED') count++;
          }
        }
      } else {
        for (const classroomId of classroomIds) {
          const status = await httpJson(
            `${baseUrl}/api/schools/${schoolId}/classrooms/${classroomId}/status`,
            'GET',
            undefined,
            teacherTokens.get(classroomId),
          );
          for (const ack of status.acks) {
            if (ack.locked === true && ack.reason === 'LOCKED') count++;
          }
        }
      }
      acksReceived = count;
      if (acksReceived >= devices) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    latencies.sort((a, b) => a - b);
    const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100;
    return {
      devices,
      connectMs,
      broadcastP50Ms: percentile(latencies, 0.5),
      broadcastP95Ms: percentile(latencies, 0.95),
      acksReceived,
      rssMb,
    };
  } finally {
    for (const ws of sockets) {
      try {
        ws.close();
      } catch {
        // noop
      }
    }
    if (server) await server.close();
  }
}

function parseArgs(argv) {
  const opts = { devices: 1000, port: 0, url: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--devices' && argv[i + 1]) {
      opts.devices = Number(argv[++i]);
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i];
    }
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  runLoadTest(opts)
    .then((result) => {
      console.log(JSON.stringify(result));
      if (result.acksReceived < result.devices) process.exit(1);
    })
    .catch((err) => {
      console.error(`[load-test] Error: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
