import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { db } from './db.ts';
import { wsHub } from './ws.ts';
import { schoolsRouter } from './routes/schools.ts';
import { guardiansRouter } from './routes/guardians.ts';
import { classroomsRouter } from './routes/classrooms.ts';
import { timeSyncRouter } from './routes/time-sync.ts';
import { enrollRouter } from './routes/enroll.ts';
import { relayRouter } from './routes/relay.ts';
import { acksRouter } from './routes/acks.ts';

const app = new Hono();

// Middleware
app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
}));

// Health check
app.get('/health', (c) => c.json({ ok: true, timestamp: Date.now(), service: 'aulafoco-backend' }));

// Montar rutas de la API
app.route('/api', schoolsRouter);
app.route('/api', guardiansRouter);
app.route('/api', classroomsRouter);
app.route('/api', timeSyncRouter);
app.route('/api', enrollRouter);
app.route('/api', relayRouter);
app.route('/api', acksRouter);

// Inicialización de datos de demo si la base está nueva
function bootstrapDemoData() {
  const demoSchoolId = 'escuela-demo';
  const school = db.getSchool(demoSchoolId);
  if (!school) {
    console.log('[Bootstrap] Creando escuela de demo:', demoSchoolId);
    db.createSchool(demoSchoolId, 'Escuela N° 1 Demo');
    db.createClassroom(demoSchoolId, 'aula-101', '5to Grado A');
  }
}

bootstrapDemoData();

const port = Number(process.env.PORT ?? 3000);
const server = serve({
  fetch: app.fetch,
  port,
}, (info) => {
  console.log(`[Aula Foco Backend] Servidor HTTP escuchando en http://localhost:${info.port}`);
});

// Inicializar WebSocket en /ws
wsHub.init(server);
console.log(`[Aula Foco Backend] WebSocket activo en ws://localhost:${port}/ws`);
