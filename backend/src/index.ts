import { resolve } from 'node:path';
import { loadAdminToken, loadSecrets, SecretsError } from './crypto/secrets.ts';
import { startServer } from './app.ts';

// `--dev` (npm run dev): permite arrancar sin AF_ENCRYPTION_KEY ni AF_PEPPER_KEY, con claves fijas
// de desarrollo, y crea la escuela de demo. Nunca usarlo con datos reales.
const dev = process.argv.includes('--dev');

let secrets;
let adminToken: string | undefined;
try {
  secrets = loadSecrets(process.env, { dev });
  adminToken = loadAdminToken(process.env, { dev, secrets });
} catch (err) {
  if (err instanceof SecretsError) {
    console.error(`[Aula Foco Backend] No arranca: ${err.message}`);
    console.error('Para desarrollo local usar `npm run dev`, que acepta claves de desarrollo.');
    process.exit(1);
  }
  throw err;
}
if (secrets.dev) {
  console.warn('[Aula Foco Backend] MODO DESARROLLO: claves fijas y públicas. No usar con datos reales.');
}

const rawPort = process.env.PORT ?? '3000';
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`[Aula Foco Backend] No arranca: PORT inválido (${rawPort}). Debe ser un entero entre 0 y 65535.`);
  process.exit(1);
}

const trustProxy = process.env.AF_TRUST_PROXY === '1';
const requireTls = process.env.AF_REQUIRE_TLS === '1';
const logJson = process.env.AF_LOG_JSON === '1';
const adminAuth = { required: !dev || Boolean(adminToken), ...(adminToken ? { masterToken: adminToken } : {}) };
const corsOrigins = (process.env.AF_CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
const running = await startServer({
  secrets,
  dbPath: resolve(process.env.DB_PATH ?? './data/aulafoco.db'),
  port,
  corsOrigins: corsOrigins.length > 0 ? corsOrigins : dev ? ['http://localhost:5173'] : [],
  trustProxy,
  requireTls,
  logJson,
  adminAuth,
});

if (dev && !running.ctx.db.getSchool('escuela-demo')) {
  console.log('[Bootstrap] Creando escuela de demo: escuela-demo');
  running.ctx.db.createSchool('escuela-demo', 'Escuela N° 1 Demo');
  running.ctx.db.createClassroom('escuela-demo', 'aula-101', '5to Grado A');
}

console.log(
  `[Aula Foco Backend] HTTP en http://localhost:${running.port} · WebSocket en ws://localhost:${running.port}/ws · adminAuth=${adminAuth.required} · trustProxy=${trustProxy} · requireTls=${requireTls} · logJson=${logJson}`,
);
