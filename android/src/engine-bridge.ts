// Acceso seguro a NativeModules compatible con React Native y Node.js/tests
const NativeModules = (globalThis as any)?.NativeModules ?? {};
const DeviceEnvModule = NativeModules?.DeviceEnvModule;
const LockOverlayModule = NativeModules?.LockOverlayModule;

import {
  createDeviceState,
  observe,
  beginTimeSync,
  ingest,
  decide,
} from '../../core/src/engine.ts';
import type {
  Decision,
  DeviceState,
  Enrollment,
  Env,
} from '../../core/src/types.ts';

export type DecisionCallback = (decision: Decision) => void;

class EngineBridge {
  private state: DeviceState | null = null;
  private ws: WebSocket | null = null;
  private backendUrl = 'http://localhost:3000';
  private wsUrl = 'ws://localhost:3000/ws';
  private decisionListeners = new Set<DecisionCallback>();
  private observeTimer: any = null;
  private syncTimer: any = null;
  private isDestroyed = false;
  private wsReconnectTimer: any = null;
  private lastLockedState: boolean | null = null;

  async getEnv(): Promise<Env> {
    if (DeviceEnvModule?.getEnv) {
      try {
        const nativeEnv = await DeviceEnvModule.getEnv();
        return {
          monoMs: Math.floor(nativeEnv.monoMs),
          bootId: String(nativeEnv.bootId),
          wallMs: Math.floor(nativeEnv.wallMs),
          autoTime: nativeEnv.autoTime ?? true,
        };
      } catch (e) {
        console.warn('Error leyendo env nativo, usando fallback:', e);
      }
    }
    // Fallback multiplataforma
    return {
      monoMs: Math.floor(performance.now()),
      bootId: 'boot-fallback-1',
      wallMs: Date.now(),
      autoTime: true,
    };
  }

  setServerUrl(url: string) {
    this.backendUrl = url.replace(/\/+$/, '');
    this.wsUrl = this.backendUrl.replace(/^http/, 'ws') + '/ws';
  }

  async init(enrollment: Enrollment) {
    this.state = createDeviceState(enrollment);
    const env = await this.getEnv();
    this.state = observe(this.state, env);

    // Iniciar conexión WebSocket con el backend
    this.connectWs(enrollment.deviceId);

    // Iniciar temporizador de observación periódica (cada 5s)
    this.startObserveLoop();

    // Iniciar sincronización de hora precisa inicial y periódica (cada 3 min)
    await this.syncTime();
    this.syncTimer = setInterval(() => this.syncTime(), 3 * 60 * 1000);

    // Primera evaluación de bloqueo
    await this.evaluate();
  }

  private connectWs(deviceId: string) {
    if (this.ws) {
      try { this.ws.close(); } catch {}
    }

    const endpoint = `${this.wsUrl}?deviceId=${encodeURIComponent(deviceId)}`;
    this.ws = new WebSocket(endpoint);

    this.ws.onopen = () => {
      console.log('[AulaFoco WS] Conectado al backend escolar');
    };

    this.ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'sync' && Array.isArray(msg.tokens)) {
          for (const token of msg.tokens) {
            await this.ingestToken(token);
          }
          await this.evaluate();
        } else if (msg.type === 'token' && typeof msg.token === 'string') {
          await this.ingestToken(msg.token);
          await this.evaluate();
        }
      } catch (err) {
        console.error('Error procesando mensaje WS:', err);
      }
    };

    this.ws.onclose = () => {
      if (this.isDestroyed) return;
      console.log('[AulaFoco WS] Desconectado, reintentando en 5s...');
      this.wsReconnectTimer = setTimeout(() => this.connectWs(deviceId), 5000);
    };

    this.ws.onerror = (err) => {
      console.warn('[AulaFoco WS] Error de conexión:', err);
    };
  }

  async syncTime() {
    if (!this.state) return;
    try {
      const env = await this.getEnv();
      const nonce = 'sync_' + Math.random().toString(36).substring(2) + Date.now().toString(36);
      this.state = beginTimeSync(this.state, env, nonce);

      const res = await fetch(`${this.backendUrl}/api/time-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schoolId: this.state.enrollment.schoolId, nonce }),
      });
      const data = await res.json();
      if (data.ok && data.token) {
        const syncEnv = await this.getEnv();
        const outcome = ingest(this.state, syncEnv, data.token);
        if (outcome.result.ok) {
          this.state = outcome.state;
          console.log('[AulaFoco TimeSync] Hora anclada con precisión cryptográfica');
        }
      }
    } catch (e) {
      console.warn('[AulaFoco TimeSync] No se pudo sincronizar hora:', e);
    }
  }

  async ingestToken(token: string) {
    if (!this.state) return;
    const env = await this.getEnv();
    const outcome = ingest(this.state, env, token);
    if (outcome.result.ok) {
      this.state = outcome.state;
      console.log('[AulaFoco Ingest] Mensaje aplicado:', outcome.result.effect);
    } else {
      console.warn('[AulaFoco Ingest] Token rechazado:', outcome.result.error, outcome.result.detail);
    }
  }

  private startObserveLoop() {
    if (this.observeTimer) clearInterval(this.observeTimer);
    this.observeTimer = setInterval(async () => {
      if (!this.state) return;
      const env = await this.getEnv();
      this.state = observe(this.state, env);
      await this.evaluate();
    }, 5000);
  }

  async evaluate(): Promise<Decision | null> {
    if (!this.state) return null;
    const env = await this.getEnv();
    const decision = decide(this.state, env);

    // Notificar a listeners (interfaz React)
    for (const listener of this.decisionListeners) {
      listener(decision);
    }

    // Gestionar el Overlay Nativo si cambió de estado
    if (this.lastLockedState !== decision.locked) {
      this.lastLockedState = decision.locked;
      if (decision.locked) {
        LockOverlayModule?.showOverlay?.(
          'Aula Foco — Clase en curso',
          'El teléfono está en pausa por orden docente.',
          decision.lockedUntil ?? 0,
        );
      } else {
        LockOverlayModule?.hideOverlay?.();
      }
    }

    // Enviar acuse al backend
    this.sendAck(decision);

    return decision;
  }

  private sendAck(decision: Decision) {
    if (!this.state) return;
    const payload = {
      deviceId: this.state.enrollment.deviceId,
      studentId: this.state.enrollment.studentId,
      locked: decision.locked,
      reason: decision.reason,
      lockedUntil: decision.lockedUntil,
      quality: decision.clock.quality,
    };

    // Intentar por WS primero
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'ack', ...payload }));
    } else {
      // Fallback a HTTP POST
      fetch(`${this.backendUrl}/api/acks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});
    }
  }

  destroy() {
    this.isDestroyed = true;
    if (this.observeTimer) clearInterval(this.observeTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer);
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.decisionListeners.clear();
  }

  onDecision(cb: DecisionCallback): () => void {
    this.decisionListeners.add(cb);
    return () => this.decisionListeners.delete(cb);
  }
}

export const engineBridge = new EngineBridge();
