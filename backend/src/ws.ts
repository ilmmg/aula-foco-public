import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import { db } from './db.ts';

interface DeviceClient {
  readonly ws: WebSocket;
  readonly deviceId: string;
  readonly studentId: string;
  readonly schoolId: string;
}

export class WebSocketHub {
  private wss: WebSocketServer | null = null;
  private clientsByDevice = new Map<string, DeviceClient>();
  private clientsByStudent = new Map<string, Set<DeviceClient>>();

  init(server: any) {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      this.handleConnection(ws, req);
    });
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage) {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const deviceId = url.searchParams.get('deviceId');

    if (!deviceId) {
      ws.close(4000, 'deviceId requerido');
      return;
    }

    const student = db.getStudentByDevice(deviceId);
    if (!student) {
      ws.close(4001, 'Dispositivo no enrolado');
      return;
    }

    const client: DeviceClient = {
      ws,
      deviceId,
      studentId: student.studentId,
      schoolId: student.schoolId,
    };

    this.clientsByDevice.set(deviceId, client);
    if (!this.clientsByStudent.has(student.studentId)) {
      this.clientsByStudent.set(student.studentId, new Set());
    }
    this.clientsByStudent.get(student.studentId)!.add(client);

    // Enviar paquete inicial de sincronización al conectar
    this.sendInitialSync(client);

    ws.on('message', (data: string | Buffer) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'ack') {
          db.saveAck(
            deviceId,
            student.studentId,
            Boolean(msg.locked),
            String(msg.reason ?? 'UNKNOWN'),
            msg.lockedUntil ? Number(msg.lockedUntil) : null,
            String(msg.quality ?? 'none'),
          );
        } else if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
        }
      } catch (err) {
        console.error('Error procesando mensaje WS:', err);
      }
    });

    ws.on('close', () => {
      this.clientsByDevice.delete(deviceId);
      const studentClients = this.clientsByStudent.get(student.studentId);
      if (studentClients) {
        studentClients.delete(client);
        if (studentClients.size === 0) {
          this.clientsByStudent.delete(student.studentId);
        }
      }
    });
  }

  private sendInitialSync(client: DeviceClient) {
    const tokens: string[] = [];

    // 1. Padrón de tutores
    const guardianRoster = db.getGuardianRoster(client.schoolId, client.studentId);
    if (guardianRoster) tokens.push(guardianRoster);

    // 2. Padrones de aula a las que pertenece
    const classroomIds = db.getClassroomsForStudent(client.schoolId, client.studentId);
    for (const cid of classroomIds) {
      const cr = db.getClassroomRoster(client.schoolId, cid);
      if (cr) tokens.push(cr);
    }

    // 3. Declaraciones de tutores (grants/revocations)
    const statements = db.getGuardianStatementsForStudent(client.schoolId, client.studentId);
    for (const stmt of statements) {
      tokens.push(stmt);
    }

    // 4. Comandos de bloqueo activos
    for (const cid of classroomIds) {
      const cmds = db.getActiveCommandsForClassroom(client.schoolId, cid);
      for (const cmd of cmds) {
        tokens.push(cmd);
      }
    }

    // Envía todos los tokens para ingest
    if (tokens.length > 0) {
      client.ws.send(JSON.stringify({ type: 'sync', tokens }));
    }
  }

  sendToDevice(deviceId: string, token: string) {
    const client = this.clientsByDevice.get(deviceId);
    if (client && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify({ type: 'token', token }));
    }
  }

  broadcastToStudent(schoolId: string, studentId: string, token: string) {
    const clients = this.clientsByStudent.get(studentId);
    if (!clients) return;
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(JSON.stringify({ type: 'token', token }));
      }
    }
  }

  broadcastToClassroom(schoolId: string, classroomId: string, token: string) {
    const studentIds = db.getStudentsForClassroom(schoolId, classroomId);
    for (const sid of studentIds) {
      this.broadcastToStudent(schoolId, sid, token);
    }
  }
}

export const wsHub = new WebSocketHub();
