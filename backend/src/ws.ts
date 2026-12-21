import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { IncomingMessage, Server } from 'node:http';
import type { Database } from './db.ts';
import { verifyDeviceAuth } from './auth/device.ts';
import { randomNonce } from './crypto/es256.ts';
import { TokenBuckets } from './middleware/rate-limit.ts';
import { CLOSE, encodeServerMessage, parseClientMessage, type ServerMessage } from './ws-protocol.ts';

interface DeviceClient {
  readonly ws: WebSocket;
  readonly deviceId: string;
  readonly studentId: string;
  readonly schoolId: string;
  readonly messages: TokenBuckets;
  lastSeenAt: number;
}

export interface HubOptions {
  /** Tiempo para responder el desafío antes de cerrar con 4003. */
  readonly authTimeoutMs?: number;
  /** Lee la primera IP de X-Forwarded-For solo si se ejecuta detrás de un proxy confiable. */
  readonly trustProxy?: boolean;
}

function studentKey(schoolId: string, studentId: string) {
  return `${schoolId}\u0000${studentId}`;
}

export class WebSocketHub {
  private wss: WebSocketServer | null = null;
  /** Un dispositivo por alumno: una conexión nueva del mismo alumno reemplaza a la anterior. */
  private clientsByStudent = new Map<string, DeviceClient>();
  private connectionsPerIp = new TokenBuckets({ capacity: 20, refillPerSecond: 0.5 });
  private readonly authTimeoutMs: number;
  private readonly trustProxy: boolean;
  private readonly db: Database;

  constructor(db: Database, options: HubOptions = {}) {
    this.db = db;
    this.authTimeoutMs = options.authTimeoutMs ?? 10_000;
    this.trustProxy = Boolean(options.trustProxy);
  }

  init(server: Server) {
    // maxPayload corta en la capa de transporte; el esquema limita cada mensaje a 1 KB.
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
    this.wss.on('connection', (ws: WebSocket, req: IncomingMessage) => this.handleConnection(ws, req));
  }

  close() {
    for (const client of this.wss?.clients ?? []) client.terminate();
    this.wss?.close();
  }

  private send(ws: WebSocket, message: ServerMessage) {
    if (ws.readyState === WebSocket.OPEN) ws.send(encodeServerMessage(message));
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage) {
    const forwarded = this.trustProxy ? req.headers['x-forwarded-for'] : undefined;
    const firstForwarded = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
    const ip = firstForwarded || req.socket.remoteAddress || 'unknown';
    if (!this.connectionsPerIp.take(ip)) {
      ws.close(CLOSE.RATE_LIMITED, 'Demasiadas conexiones');
      return;
    }

    const nonce = randomNonce();
    let client: DeviceClient | null = null;
    const timer = setTimeout(() => {
      if (!client) ws.close(CLOSE.AUTH_TIMEOUT, 'Desafío sin responder');
    }, this.authTimeoutMs);

    this.send(ws, { type: 'challenge', v: 1, nonce });

    ws.on('message', (data: RawData, isBinary: boolean) => {
      const parsed = parseClientMessage(data, isBinary);
      if (!parsed.ok) {
        ws.close(CLOSE.PROTOCOL_VIOLATION, parsed.error);
        return;
      }
      const msg = parsed.value;

      if (!client) {
        if (msg.type !== 'auth') {
          ws.close(CLOSE.PROTOCOL_VIOLATION, 'Primero hay que responder el desafío');
          return;
        }
        const student = verifyDeviceAuth(this.db, nonce, msg.deviceId, msg.sig);
        if (!student) {
          ws.close(CLOSE.AUTH_FAILED, 'Autenticación del dispositivo fallida');
          return;
        }
        clearTimeout(timer);
        client = {
          ws,
          deviceId: msg.deviceId,
          studentId: student.studentId,
          schoolId: student.schoolId,
          messages: new TokenBuckets({ capacity: 20, refillPerSecond: 1 }),
          lastSeenAt: Date.now(),
        };
        const key = studentKey(client.schoolId, client.studentId);
        const previous = this.clientsByStudent.get(key);
        if (previous) previous.ws.close(CLOSE.REPLACED, 'Otra conexión del mismo dispositivo');
        this.clientsByStudent.set(key, client);
        this.sendInitialSync(client);
        return;
      }

      if (!client.messages.take('m')) {
        ws.close(CLOSE.RATE_LIMITED, 'Demasiados mensajes');
        return;
      }
      if (msg.type === 'auth') {
        ws.close(CLOSE.PROTOCOL_VIOLATION, 'El dispositivo ya está autenticado');
      } else if (msg.type === 'ack') {
        client.lastSeenAt = Date.now();
        // La identidad sale de la clave autenticada, nunca del mensaje.
        this.db.saveAck(client.schoolId, client.studentId, msg);
      } else {
        client.lastSeenAt = Date.now();
        this.send(ws, { type: 'pong', t: client.lastSeenAt });
      }
    });

    // Errores del socket (por ejemplo, un mensaje de más de maxPayload): se cierra esta conexión,
    // nunca se propagan; sin este manejador, el evento sin atender tiraría abajo el proceso.
    ws.on('error', () => ws.terminate());

    ws.on('close', () => {
      clearTimeout(timer);
      if (!client) return;
      const key = studentKey(client.schoolId, client.studentId);
      if (this.clientsByStudent.get(key) === client) this.clientsByStudent.delete(key);
    });
  }

  private sendInitialSync(client: DeviceClient) {
    const tokens: string[] = [];
    const guardianRoster = this.db.getGuardianRoster(client.schoolId, client.studentId);
    if (guardianRoster) tokens.push(guardianRoster);
    const classroomIds = this.db.getClassroomsForStudent(client.schoolId, client.studentId);
    for (const cid of classroomIds) {
      const roster = this.db.getClassroomRoster(client.schoolId, cid);
      if (roster) tokens.push(roster);
    }
    tokens.push(...this.db.getGuardianStatementsForStudent(client.schoolId, client.studentId));
    for (const cid of classroomIds) tokens.push(...this.db.getActiveCommandsForClassroom(client.schoolId, cid));
    this.send(client.ws, { type: 'sync', tokens });
  }

  /** Cierra la conexión de un dispositivo cuya clave fue reemplazada por un re-enrolamiento. */
  revokeDevice(deviceId: string) {
    for (const client of this.clientsByStudent.values()) {
      if (client.deviceId === deviceId) client.ws.close(CLOSE.DEVICE_REVOKED, 'Clave de dispositivo revocada');
    }
  }

  getStudentPresence(schoolId: string, studentId: string): { connected: boolean; lastSeenAt: number | null } {
    const client = this.clientsByStudent.get(studentKey(schoolId, studentId));
    if (!client || client.ws.readyState !== WebSocket.OPEN) {
      return { connected: false, lastSeenAt: null };
    }
    return { connected: true, lastSeenAt: client.lastSeenAt };
  }

  connectedCount(): number {
    let count = 0;
    for (const client of this.clientsByStudent.values()) {
      if (client.ws.readyState === WebSocket.OPEN) count++;
    }
    return count;
  }

  broadcastToStudent(schoolId: string, studentId: string, token: string) {
    const client = this.clientsByStudent.get(studentKey(schoolId, studentId));
    if (client) this.send(client.ws, { type: 'token', token });
  }

  broadcastToClassroom(schoolId: string, classroomId: string, token: string) {
    for (const sid of this.db.getStudentsForClassroom(schoolId, classroomId)) this.broadcastToStudent(schoolId, sid, token);
  }
}
