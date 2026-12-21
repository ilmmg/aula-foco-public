import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Database } from './db.ts';
import { WebSocketHub, type HubOptions } from './ws.ts';
import { ChallengeStore } from './auth/operators.ts';
import type { Secrets } from './crypto/secrets.ts';
import type { AppContext } from './context.ts';
import { rateLimit } from './middleware/rate-limit.ts';
import { schoolsRouter } from './routes/schools.ts';
import { studentsRouter } from './routes/students.ts';
import { guardiansRouter } from './routes/guardians.ts';
import { classroomsRouter } from './routes/classrooms.ts';
import { timeSyncRouter } from './routes/time-sync.ts';
import { enrollRouter } from './routes/enroll.ts';
import { relayRouter } from './routes/relay.ts';
import { authRouter } from './routes/auth.ts';

export interface ServerOptions {
  readonly secrets: Secrets;
  /** Ruta del archivo SQLite o ':memory:'. */
  readonly dbPath: string;
  /** 0 elige un puerto libre (pruebas). */
  readonly port: number;
  /** Orígenes permitidos por CORS. Vacío: ninguno (misma origen o proxy). */
  readonly corsOrigins?: readonly string[];
  readonly hub?: HubOptions;
}

export interface RunningServer {
  readonly ctx: AppContext;
  readonly port: number;
  close(): Promise<void>;
}

const MAX_API_BODY_BYTES = 128 * 1024;

export function createApp(ctx: AppContext, corsOrigins: readonly string[] = []) {
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
  });
  if (corsOrigins.length > 0) {
    app.use('/api/*', cors({ origin: [...corsOrigins], allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization'] }));
  }

  // Límites por IP: general, y más estricto donde se prueban credenciales.
  app.use('/api/*', rateLimit('api', { capacity: 120, refillPerSecond: 2 }));
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_API_BODY_BYTES,
      onError: (c) => c.json({ ok: false, error: 'Cuerpo de la petición demasiado grande' }, 413),
    }),
  );
  app.use('/api/auth/*', rateLimit('auth', { capacity: 20, refillPerSecond: 0.2 }));
  app.use('/api/enroll', rateLimit('enroll', { capacity: 10, refillPerSecond: 0.1 }));

  app.get('/health', (c) => c.json({ ok: true, timestamp: Date.now(), service: 'aulafoco-backend' }));

  const routers: Array<(ctx: AppContext) => Hono<any>> = [schoolsRouter, studentsRouter, guardiansRouter, classroomsRouter, timeSyncRouter, enrollRouter, relayRouter, authRouter];
  for (const router of routers) {
    app.route('/api', router(ctx));
  }

  app.notFound((c) => c.json({ ok: false, error: 'Ruta no encontrada' }, 404));
  app.onError((err, c) => {
    console.error('[Aula Foco Backend] Error no controlado:', err);
    return c.json({ ok: false, error: 'Error interno del servidor' }, 500);
  });
  return app;
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const db = new Database(options.dbPath, options.secrets);
  const hub = new WebSocketHub(db, options.hub);
  const ctx: AppContext = { db, hub, secrets: options.secrets, challenges: new ChallengeStore() };
  const app = createApp(ctx, options.corsOrigins);

  const server = await new Promise<Server>((resolve) => {
    const s = serve({ fetch: app.fetch, port: options.port }, () => resolve(s as Server)) as Server;
  });
  hub.init(server);

  return {
    ctx,
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        hub.close();
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections?.();
      }),
  };
}
