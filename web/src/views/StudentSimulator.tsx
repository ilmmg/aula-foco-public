import React, { useState, useEffect, useRef } from 'react';
import { getOrCreateStoredKey, signText, type EcPublicJwk } from '../crypto.ts';
import { api, demoStudentId } from '../api.ts';
import { Smartphone, Shield, Lock, Unlock, Wifi, WifiOff, PhoneCall, AlertTriangle, RefreshCw } from 'lucide-react';

// Un enrolamiento en curso por alumno: en desarrollo React ejecuta los efectos dos veces, y un
// segundo ticket invalidaría al primero.
const enrollInFlight = new Map<string, Promise<void>>();

export function StudentSimulator({ schoolId }: { schoolId: string }) {
  const [deviceId, setDeviceId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [isAirplaneMode, setIsAirplaneMode] = useState(false);
  const [locked, setLocked] = useState(false);
  const [reason, setReason] = useState('NO_SESSION');
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [countdown, setCountdown] = useState('—');
  const [receivedTokens, setReceivedTokens] = useState<string[]>([]);
  const [hasTutorGrant, setHasTutorGrant] = useState(false);
  const [hasTeacherLock, setHasTeacherLock] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  // Estado de las dos llaves para el manejador del WebSocket: el estado de React que ese manejador
  // ve es el del render en que se conectó, así que se lee de una referencia siempre actual.
  const keysRef = useRef<{ grant: boolean; lock: boolean; until: number | null }>({ grant: false, lock: false, until: null });

  // Auto-enrolar y conectar al iniciar
  useEffect(() => {
    initSimulator();
    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, [schoolId, isAirplaneMode]);

  // Actualizar cuenta regresiva
  useEffect(() => {
    if (!locked || !lockedUntil) {
      setCountdown('—');
      return;
    }
    const update = () => {
      const now = Date.now();
      const diff = Math.max(0, lockedUntil - now);
      if (diff === 0) {
        setLocked(false);
        setReason('SESSION_EXPIRED');
        setCountdown('00:00');
        sendAck(false, 'SESSION_EXPIRED', null);
        return;
      }
      const m = Math.floor(diff / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setCountdown(`${m}m ${s < 10 ? '0' : ''}${s}s`);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [locked, lockedUntil]);

  function ensureEnrolled(sid: string, device: { keyPair: CryptoKeyPair; publicJwk: EcPublicJwk; kid: string }) {
    const key = `${schoolId}:${sid}:${device.kid}`;
    let pending = enrollInFlight.get(key);
    if (!pending) {
      pending = enrollOnce(sid, device).finally(() => enrollInFlight.delete(key));
      enrollInFlight.set(key, pending);
    }
    return pending;
  }

  async function enrollOnce(sid: string, device: { keyPair: CryptoKeyPair; publicJwk: EcPublicJwk; kid: string }) {
    const flag = `af_sim_enrolled_${schoolId}_${sid}`;
    if (localStorage.getItem(flag) === device.kid) return;
    // Demo: el simulador pide su propio QR. Un teléfono real escanea el que muestra la escuela.
    const ticket = await api(`/schools/${schoolId}/students/${sid}/enrollment-tickets`, { body: {} });
    if (!ticket.data.ok) throw new Error(ticket.data.error);
    const proof = await signText(device.keyPair.privateKey, `af-enroll:v1:${schoolId}:${sid}:${ticket.data.ticket}`);
    const enrolled = await api('/enroll', {
      body: { schoolId, studentId: sid, ticket: ticket.data.ticket, deviceKey: device.publicJwk, proof },
    });
    if (!enrolled.data.ok) throw new Error(enrolled.data.error);
    localStorage.setItem(flag, device.kid);
  }

  async function initSimulator() {
    // 1. Alumno de demo y clave del "teléfono" (en la app real, en Android Keystore)
    let sid: string;
    let device: { keyPair: CryptoKeyPair; publicJwk: EcPublicJwk; kid: string };
    try {
      sid = await demoStudentId(schoolId);
      setStudentId(sid);
      device = await getOrCreateStoredKey('simulador-telefono');
      setDeviceId(device.kid);
      await ensureEnrolled(sid, device);
    } catch (e) {
      console.warn('Error enrolando en simulador:', e);
      return;
    }

    if (isAirplaneMode) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setIsConnected(false);
      return;
    }

    // 2. WebSocket: la identidad sale de la clave, respondiendo el desafío del servidor
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'challenge') {
          const sig = await signText(device.keyPair.privateKey, `af-ws-auth:v1:${msg.nonce}`);
          ws.send(JSON.stringify({ type: 'auth', deviceId: device.kid, sig }));
        } else if (msg.type === 'sync' && Array.isArray(msg.tokens)) {
          setIsConnected(true);
          fetch('/api/time-sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ schoolId, nonce: 'nonce_sim_' + Date.now() }),
          }).catch(() => {});
          msg.tokens.forEach(processToken);
        } else if (msg.type === 'token' && typeof msg.token === 'string') {
          processToken(msg.token);
        }
      } catch (err) {
        console.error('Error procesando mensaje WS en simulador:', err);
      }
    };

    ws.onclose = (event) => {
      setIsConnected(false);
      // 4001: la clave ya no está enrolada (base reiniciada o teléfono reemplazado): re-enrolar al reconectar.
      if (event.code === 4001 || event.code === 4004) localStorage.removeItem(`af_sim_enrolled_${schoolId}_${sid}`);
    };
  }

  function processToken(token: string) {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return;
      const header = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));

      setReceivedTokens((prev) => [token, ...prev.slice(0, 9)]);

      if (header.typ === 'af-grant+jws') {
        keysRef.current.grant = true;
        setHasTutorGrant(true);
        evaluateTwoKeys(true, keysRef.current.lock, keysRef.current.until);
      } else if (header.typ === 'af-revoke+jws') {
        keysRef.current.grant = false;
        setHasTutorGrant(false);
        setLocked(false);
        setReason('REVOKED_BY_GUARDIAN');
        sendAck(false, 'REVOKED_BY_GUARDIAN', null);
      } else if (header.typ === 'af-cmd+jws') {
        if (payload.action === 'lock') {
          keysRef.current.lock = true;
          keysRef.current.until = payload.exp;
          setHasTeacherLock(true);
          setActiveSessionId(payload.sessionId);
          setLockedUntil(payload.exp);
          evaluateTwoKeys(keysRef.current.grant, true, payload.exp);
        } else if (payload.action === 'unlock') {
          keysRef.current.lock = false;
          keysRef.current.until = null;
          setHasTeacherLock(false);
          setActiveSessionId(null);
          setLocked(false);
          setReason('NO_SESSION');
          sendAck(false, 'NO_SESSION', null);
        }
      }
    } catch (e) {
      console.warn('Error parseando token en simulador:', e);
    }
  }

  function evaluateTwoKeys(tutorAuthorized: boolean, teacherOrdered: boolean, until: number | null) {
    if (teacherOrdered && tutorAuthorized) {
      // Ambas llaves coinciden: BLOQUEADO
      setLocked(true);
      setReason('LOCKED');
      setLockedUntil(until);
      sendAck(true, 'LOCKED', until);
    } else if (teacherOrdered && !tutorAuthorized) {
      // Docente ordenó pero falta llave del tutor
      setLocked(false);
      setReason('NO_AUTHORIZATION');
      sendAck(false, 'NO_AUTHORIZATION', null);
    } else {
      setLocked(false);
      setReason('NO_SESSION');
      sendAck(false, 'NO_SESSION', null);
    }
  }

  function sendAck(isLocked: boolean, currentReason: string, until: number | null) {
    // Esquema cerrado: bloqueado si y solo si LOCKED, y solo entonces lleva hora de fin. Sin studentId
    // ni deviceId: el servidor sabe quién es por la clave con que se autenticó la conexión.
    if (isLocked && until === null) return;
    const ack = { type: 'ack', locked: isLocked, reason: currentReason, lockedUntil: isLocked ? until : null, quality: 'synced' };
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(ack));
    }
  }

  return (
    <div className="space-y-6">
      {/* Controles de Simulación */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-indigo-600" />
            <h2 className="font-bold text-slate-800">Simulador de Teléfono Alumno en Vivo</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Dispositivo (huella de su clave): <span className="font-mono text-slate-700">{deviceId ? deviceId.slice(0, 12) + "…" : "—"}</span> &middot; Alumno: <span className="font-mono text-slate-700">{studentId}</span>
          </p>
        </div>

        {/* Botones de acción del simulador */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsAirplaneMode(!isAirplaneMode)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              isAirplaneMode
                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {isAirplaneMode ? <WifiOff className="w-4 h-4 text-amber-600" /> : <Wifi className="w-4 h-4 text-slate-500" />}
            <span>Modo Avión {isAirplaneMode ? 'ACTIVO' : 'desactivado'}</span>
          </button>

          <button
            onClick={initSimulator}
            className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-3 py-1.5 rounded-lg text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reconectar</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
        {/* FRAME DEL TELÉFONO */}
        <div className="md:col-span-5 flex justify-center">
          <div className="w-[320px] h-[640px] bg-slate-900 rounded-[44px] p-3 shadow-2xl border-4 border-slate-700 relative flex flex-col">
            {/* Notch */}
            <div className="w-36 h-4 bg-slate-800 rounded-b-xl mx-auto absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center">
              <div className="w-2.5 h-2.5 rounded-full bg-slate-950 mr-3" />
              <div className="w-2 h-2 rounded-full bg-blue-950/80" />
            </div>

            {/* Pantalla Interna */}
            <div className="flex-1 rounded-[34px] overflow-hidden bg-slate-950 relative flex flex-col">
              {/* Barra de estado del móvil */}
              <div className="h-7 px-5 pt-1.5 flex items-center justify-between text-[11px] text-slate-300 z-10">
                <span className="font-semibold">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <div className="flex items-center gap-1.5">
                  {isAirplaneMode ? <WifiOff className="w-3 h-3 text-amber-400" /> : <Wifi className="w-3 h-3 text-emerald-400" />}
                  <span className="text-[10px]">98%</span>
                </div>
              </div>

              {/* CONTENIDO SEGÚN ESTADO DE BLOQUEO */}
              {locked ? (
                /* PANTALLA DE BLOQUEO */
                <div className="flex-1 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 p-5 flex flex-col justify-between items-center text-center">
                  <div className="w-full flex flex-col items-center pt-8">
                    <div className="w-20 h-20 rounded-full bg-rose-500/15 border-2 border-rose-500 flex items-center justify-center mb-4">
                      <Lock className="w-10 h-10 text-rose-500 animate-pulse" />
                    </div>
                    <h3 className="text-white font-bold text-lg leading-tight">Modo Aula Foco</h3>
                    <p className="text-slate-400 text-xs mt-1 px-2">
                      Teléfono pausado por orden docente durante el horario escolar autorizado.
                    </p>

                    {/* Tarjeta de Contador */}
                    <div className="w-full mt-6 bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
                      <span className="text-[10px] font-bold text-rose-400 tracking-wider">TIEMPO RESTANTE</span>
                      <div className="text-3xl font-extrabold text-white mt-1 tracking-wider">{countdown}</div>
                      <span className="text-[10px] text-slate-500 mt-1 block">
                        Desbloqueo automático garantizado
                      </span>
                    </div>
                  </div>

                  <div className="w-full space-y-3 pb-2">
                    <div className="p-2 bg-slate-900/60 border border-slate-800/80 rounded-xl text-[10px] text-slate-400">
                      🔒 Privacidad garantizada: la escuela no accede a tus datos personales.
                    </div>
                    <button
                      onClick={() => alert('Marcando al 911 (llamada de emergencia siempre permitida por protocolo)')}
                      className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md shadow-rose-900/30"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Llamada de Emergencia (911)</span>
                    </button>
                  </div>
                </div>
              ) : (
                /* PANTALLA DISPOSITIVO LIBRE */
                <div className="flex-1 bg-slate-50 p-5 flex flex-col justify-between">
                  <div className="pt-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-white">
                          <Shield className="w-4 h-4" />
                        </div>
                        <div>
                          <h4 className="font-bold text-xs text-slate-800">Aula Foco</h4>
                          <span className="text-[10px] text-slate-500">Protección en segundo plano</span>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                        Libre
                      </span>
                    </div>

                    <div className="p-3.5 bg-white border border-slate-200 rounded-xl shadow-xs space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">Estado:</span>
                        <span className="font-semibold text-slate-800">Sin Bloqueo Activo</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">Motivo:</span>
                        <span className="font-mono text-[11px] text-slate-600">{reason}</span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">Reloj:</span>
                        <span className="text-emerald-700 font-semibold text-[11px]">Sincronizado ES256</span>
                      </div>
                    </div>

                    <div className="p-3 bg-indigo-50/70 border border-indigo-100 rounded-xl text-[11px] text-indigo-900 space-y-1">
                      <strong>Llave 1 (Tutor):</strong> {hasTutorGrant ? '✅ Autorizado' : '⏳ Pendiente'}
                      <br />
                      <strong>Llave 2 (Docente):</strong> {hasTeacherLock ? '🔒 Bloqueo ordenado' : '🟢 Libre'}
                    </div>
                  </div>

                  <div className="text-center pb-2 text-[10px] text-slate-400">
                    El teléfono se bloqueará automáticamente cuando el docente presione "Bloquear" y el tutor lo haya autorizado.
                  </div>
                </div>
              )}
            </div>

            {/* Barra inferior de gestos */}
            <div className="w-28 h-1 bg-slate-700 rounded-full mx-auto mt-2" />
          </div>
        </div>

        {/* PANEL DE DETALLES TÉCNICOS */}
        <div className="md:col-span-7 space-y-6">
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
              <Shield className="w-4 h-4 text-indigo-600" />
              <span>Verificación de las Dos Llaves de Seguridad</span>
            </h3>

            <div className="space-y-2 text-xs">
              <div className="p-3 border rounded-lg bg-slate-50 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">Llave 1 — Consentimiento del Tutor</div>
                  <div className="text-slate-500 text-[11px]">Firma de ventanas horarias escolares con clave privada P-256</div>
                </div>
                {hasTutorGrant ? (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">AUTORIZADO</span>
                ) : (
                  <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold text-[11px]">PENDIENTE</span>
                )}
              </div>

              <div className="p-3 border rounded-lg bg-slate-50 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-800">Llave 2 — Orden del Docente</div>
                  <div className="text-slate-500 text-[11px]">Comando firmado emitido por el docente de este aula</div>
                </div>
                {hasTeacherLock ? (
                  <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-800 font-bold text-[11px]">ORDEN ACTIVA</span>
                ) : (
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-bold text-[11px]">SIN ORDEN</span>
                )}
              </div>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>Demostración de Anti-Evasión Offline:</strong>
                <div>
                  Podés activar el botón <strong>"Modo Avión"</strong> mientras el teléfono está bloqueado: verás que la pantalla permanece bloqueada y la cuenta regresiva continúa exactamente igual gracias al reloj monotónico y las anclas firmadas.
                </div>
              </div>
            </div>
          </div>

          {/* Tokens Recibidos */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Últimos Tokens JWS Ingestados por el Teléfono
            </h4>
            {receivedTokens.length === 0 ? (
              <p className="text-xs text-slate-400">Esperando mensajes del servidor...</p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {receivedTokens.map((t, i) => (
                  <div key={i} className="p-2 bg-slate-50 border rounded font-mono text-[10px] text-slate-600 break-all select-all">
                    {t.substring(0, 60)}...
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
