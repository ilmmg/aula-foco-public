import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  AlertTriangle,
  Clock,
  Lock,
  PhoneCall,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import logoMark from '../assets/logo-mark.webp';
import {
  getOrCreateRoleKey,
  randomNonce,
  signText,
  type StoredKeyInfo,
} from '../crypto.ts';
import { api, demoStudentId, type StudentItem } from '../api.ts';
import { aliasOf } from '../aliases.ts';
import {
  decodeJws,
  jwsTypeLabel,
  type CommandPayload,
  type GrantPayload,
  type GuardianRosterPayload,
  type RevokePayload,
} from '../jws.ts';
import {
  formatTimeShort,
  PLATFORM_OFF_REASONS,
  reasonLabel,
  timeQualityLabel,
  type PlatformOffReason,
} from '../status.ts';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Select,
} from '../components/ui.tsx';
import { TokenInspector } from '../components/TokenInspector.tsx';

// Un enrolamiento en curso por alumno: React StrictMode ejecuta efectos dos veces en desarrollo y
// un segundo ticket invalidaría al primero.
const enrollInFlight = new Map<string, Promise<void>>();

interface GuardianStatement {
  readonly kind: 'grant' | 'revoke';
  readonly seq: number;
  readonly grant?: GrantPayload;
}

interface SimulatorEngineState {
  guardianRoster: GuardianRosterPayload | null;
  statementsByGid: Map<string, GuardianStatement>;
  endedSessions: Set<string>;
  activeLocks: Map<string, CommandPayload>;
  clockQuality: 'synced' | 'degraded' | 'none';
  lastSyncAt: number | null;
  platformFault: 'none' | PlatformOffReason;
  hadExpiredLock: boolean;
}

interface DecisionSnapshot {
  readonly locked: boolean;
  readonly reason: string;
  readonly lockedUntil: number | null;
  readonly hasTutorGrant: boolean;
  readonly hasTutorRevoke: boolean;
  readonly hasTeacherLock: boolean;
  readonly activeSessionId: string | null;
  readonly inAuthorizedWindow: boolean;
  readonly clockQuality: 'synced' | 'degraded' | 'none';
}

function createEmptyEngine(): SimulatorEngineState {
  return {
    guardianRoster: null,
    statementsByGid: new Map(),
    endedSessions: new Set(),
    activeLocks: new Map(),
    clockQuality: 'none',
    lastSyncAt: null,
    platformFault: 'none',
    hadExpiredLock: false,
  };
}

function isInsideGrantWindow(grant: GrantPayload, now: number): boolean {
  if (now < grant.validFrom || now > grant.validUntil) return false;
  return grant.windows.some(([start, end]) => now >= start && now <= end);
}

function evaluateEngine(engine: SimulatorEngineState, now: number): DecisionSnapshot {
  const activeGids = engine.guardianRoster
    ? engine.guardianRoster.guardians.filter((g) => g.status === 'active').map((g) => g.gid)
    : [...engine.statementsByGid.keys()];

  let hasTutorRevoke = false;
  let hasTutorGrant = false;
  let inAuthorizedWindow = false;

  for (const gid of activeGids) {
    const stmt = engine.statementsByGid.get(gid);
    if (!stmt) continue;
    if (stmt.kind === 'revoke') {
      hasTutorRevoke = true;
    } else if (stmt.kind === 'grant' && stmt.grant) {
      hasTutorGrant = true;
      if (isInsideGrantWindow(stmt.grant, now)) {
        inAuthorizedWindow = true;
      }
    }
  }

  // Filtra locks no terminados y no expirados
  let currentLock: CommandPayload | null = null;
  for (const [sid, cmd] of engine.activeLocks) {
    if (engine.endedSessions.has(sid)) continue;
    const exp = cmd.exp ?? 0;
    if (exp <= now) {
      engine.hadExpiredLock = true;
      engine.activeLocks.delete(sid);
      continue;
    }
    if (!currentLock || (cmd.iat ?? 0) > (currentLock.iat ?? 0)) {
      currentLock = cmd;
    }
  }

  const hasTeacherLock = currentLock !== null;
  const activeSessionId = currentLock?.sessionId ?? null;
  const base = {
    hasTutorGrant,
    hasTutorRevoke,
    hasTeacherLock,
    activeSessionId,
    inAuthorizedWindow,
    clockQuality: engine.clockQuality,
  };

  if (engine.platformFault !== 'none') {
    return { ...base, locked: false, reason: engine.platformFault, lockedUntil: null };
  }

  if (hasTutorRevoke) {
    return { ...base, locked: false, reason: 'REVOKED_BY_GUARDIAN', lockedUntil: null };
  }

  if (!currentLock) {
    return {
      ...base,
      locked: false,
      reason: engine.hadExpiredLock ? 'SESSION_EXPIRED' : 'NO_SESSION',
      lockedUntil: null,
    };
  }

  if (currentLock.nbf !== undefined && now < currentLock.nbf) {
    return { ...base, locked: false, reason: 'SESSION_PENDING', lockedUntil: null };
  }

  if (engine.clockQuality === 'none') {
    return { ...base, locked: false, reason: 'NO_TRUSTED_TIME', lockedUntil: null };
  }

  if (!hasTutorGrant) {
    return { ...base, locked: false, reason: 'NO_AUTHORIZATION', lockedUntil: null };
  }

  if (!inAuthorizedWindow) {
    return { ...base, locked: false, reason: 'OUTSIDE_AUTHORIZED_WINDOW', lockedUntil: null };
  }

  // Acotar bloqueo al fin de la ventana del tutor si termina antes que la sesión docente
  let lockUntil = currentLock.exp!;
  for (const gid of activeGids) {
    const stmt = engine.statementsByGid.get(gid);
    if (stmt?.kind === 'grant' && stmt.grant) {
      for (const [start, end] of stmt.grant.windows) {
        if (now >= start && now <= end) {
          lockUntil = Math.min(lockUntil, end);
        }
      }
    }
  }

  return { ...base, locked: true, reason: 'LOCKED', lockedUntil: lockUntil };
}

function summarizeToken(token: string): { type: string; detail: string } {
  const decoded = decodeJws(token);
  if (!decoded) return { type: 'Token', detail: token.slice(0, 32) + '…' };
  const typ = jwsTypeLabel(decoded.header.typ);
  const p = decoded.payload as Record<string, unknown>;
  switch (decoded.header.typ) {
    case 'af-grant+jws':
      return { type: typ, detail: `gid=${String(p.gid)} · seq=${String(p.seq)}` };
    case 'af-revoke+jws':
      return { type: typ, detail: `gid=${String(p.gid)} · seq=${String(p.seq)}` };
    case 'af-cmd+jws':
      return {
        type: typ,
        detail: `${p.action === 'lock' ? 'LOCK' : 'UNLOCK'} · sesión ${String(p.sessionId)}`,
      };
    case 'af-guardians+jws':
      return { type: typ, detail: `v${String(p.version)} · ${Array.isArray(p.guardians) ? p.guardians.length : 0} tutor(es)` };
    case 'af-classroom+jws':
      return { type: typ, detail: `${String(p.classroomId)} · v${String(p.version)}` };
    default:
      return { type: typ, detail: decoded.header.kid?.slice(0, 12) ?? '' };
  }
}

export function StudentSimulator({ schoolId }: { schoolId: string }) {
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [studentId, setStudentId] = useState('');
  const [device, setDevice] = useState<StoredKeyInfo | null>(null);
  const [enrolledFor, setEnrolledFor] = useState<string | null>(null);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  const [wsStatus, setWsStatus] = useState<'idle' | 'connecting' | 'connected' | 'offline' | 'error'>('idle');
  const [wsNotice, setWsNotice] = useState<string | null>(null);
  const [isAirplaneMode, setIsAirplaneMode] = useState(false);
  const [platformFault, setPlatformFault] = useState<'none' | PlatformOffReason>('none');
  const [reconnectTick, setReconnectTick] = useState(0);

  const [decision, setDecision] = useState<DecisionSnapshot>(() => evaluateEngine(createEmptyEngine(), Date.now()));
  const [countdown, setCountdown] = useState('—');
  const [phoneClock, setPhoneClock] = useState(() =>
    new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }),
  );
  const [receivedTokens, setReceivedTokens] = useState<string[]>([]);
  const [selectedToken, setSelectedToken] = useState<string | null>(null);
  const [emergencyNotice, setEmergencyNotice] = useState(false);

  const engineRef = useRef<SimulatorEngineState>(createEmptyEngine());
  const platformFaultRef = useRef<'none' | PlatformOffReason>('none');
  const wsRef = useRef<WebSocket | null>(null);
  const connGenRef = useRef(0);
  const lastAckSigRef = useRef('');

  useEffect(() => {
    platformFaultRef.current = platformFault;
  }, [platformFault]);

  // Actualiza hora en barra de estado del teléfono
  useEffect(() => {
    const timer = window.setInterval(() => {
      setPhoneClock(new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Lista de alumnos de la escuela (o crea demo si no hay ninguno)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await api<{ ok: boolean; students?: StudentItem[] }>(`/schools/${schoolId}/students`);
      if (cancelled) return;
      if (res.data.ok && res.data.students && res.data.students.length > 0) {
        setStudents(res.data.students);
        setStudentId((prev) =>
          prev && res.data.students!.some((s) => s.studentId === prev) ? prev : res.data.students![0].studentId,
        );
      } else {
        try {
          const demoId = await demoStudentId(schoolId);
          if (cancelled) return;
          setStudents([{ studentId: demoId, deviceEnrolled: false }]);
          setStudentId(demoId);
        } catch (err) {
          if (!cancelled) {
            setEnrollError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [schoolId]);

  const sendAck = useCallback((snap: DecisionSnapshot, force = false) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // Esquema cerrado de ws-protocol.ts: locked === (reason === 'LOCKED') && locked === (lockedUntil !== null)
    const isLocked = snap.locked && snap.reason === 'LOCKED' && snap.lockedUntil !== null;
    const payload = {
      type: 'ack',
      locked: isLocked,
      reason: isLocked ? 'LOCKED' : snap.reason === 'LOCKED' ? 'NO_SESSION' : snap.reason,
      lockedUntil: isLocked ? snap.lockedUntil : null,
      quality: snap.clockQuality,
    };
    const sig = JSON.stringify(payload);
    if (!force && sig === lastAckSigRef.current) return;
    lastAckSigRef.current = sig;
    ws.send(sig);
  }, []);

  const recompute = useCallback(
    (forceAck = false) => {
      const snap = evaluateEngine(engineRef.current, Date.now());
      setDecision(snap);
      sendAck(snap, forceAck);
      return snap;
    },
    [sendAck],
  );

  // Enrolar dispositivo (una clave distinta por alumno para respetar 1 clave -> 1 alumno del backend)
  const enrollDeviceFor = useCallback(
    async (sid: string, force = false) => {
      setEnrollError(null);
      setEnrolledFor(null);
      engineRef.current = createEmptyEngine();
      engineRef.current.platformFault = platformFaultRef.current;
      setReceivedTokens([]);
      setSelectedToken(null);
      lastAckSigRef.current = '';

      const key = await getOrCreateRoleKey('device', `sim-${sid}`);
      setDevice(key);

      const enrollKey = `${schoolId}:${sid}:${key.kid}`;
      const flag = `af_sim_enrolled_${schoolId}_${sid}`;
      if (force) localStorage.removeItem(flag);

      let pending = enrollInFlight.get(enrollKey);
      if (!pending) {
        pending = (async () => {
          if (localStorage.getItem(flag) === key.kid) return;
          const ticket = await api<{ ok: boolean; ticket?: string; error?: string }>(
            `/schools/${schoolId}/students/${sid}/enrollment-tickets`,
            { body: {} },
          );
          if (!ticket.data.ok || !ticket.data.ticket) {
            throw new Error(ticket.data.error ?? 'No se pudo emitir el ticket de enrolamiento.');
          }
          const proof = await signText(
            key.keyPair.privateKey,
            `af-enroll:v1:${schoolId}:${sid}:${ticket.data.ticket}`,
          );
          const enrolled = await api<{ ok: boolean; error?: string }>('/enroll', {
            body: {
              schoolId,
              studentId: sid,
              ticket: ticket.data.ticket,
              deviceKey: key.publicJwk,
              proof,
            },
          });
          if (!enrolled.data.ok) {
            throw new Error(enrolled.data.error ?? 'No se pudo enrolar el dispositivo simulado.');
          }
          localStorage.setItem(flag, key.kid);
        })().finally(() => enrollInFlight.delete(enrollKey));
        enrollInFlight.set(enrollKey, pending);
      }

      await pending;
      setEnrolledFor(`${schoolId}:${sid}`);
    },
    [schoolId],
  );

  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    enrollDeviceFor(studentId).catch((err) => {
      if (!cancelled) {
        setEnrollError(err instanceof Error ? err.message : 'Error al enrolar el simulador.');
        setWsStatus('error');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [studentId, enrollDeviceFor]);

  const ingestToken = useCallback((rawToken: string) => {
    const decoded = decodeJws(rawToken);
    if (!decoded) return;
    const typ = decoded.header.typ;
    const engine = engineRef.current;

    setReceivedTokens((prev) => [rawToken, ...prev.filter((t) => t !== rawToken)].slice(0, 14));

    if (typ === 'af-guardians+jws') {
      const p = decoded.payload as unknown as GuardianRosterPayload;
      if (!engine.guardianRoster || p.version >= engine.guardianRoster.version) {
        engine.guardianRoster = p;
      }
    } else if (typ === 'af-grant+jws') {
      const p = decoded.payload as unknown as GrantPayload;
      const prev = engine.statementsByGid.get(p.gid);
      if (!prev || p.seq > prev.seq) {
        engine.statementsByGid.set(p.gid, { kind: 'grant', seq: p.seq, grant: p });
      }
    } else if (typ === 'af-revoke+jws') {
      const p = decoded.payload as unknown as RevokePayload;
      const prev = engine.statementsByGid.get(p.gid);
      if (!prev || p.seq >= prev.seq) {
        engine.statementsByGid.set(p.gid, { kind: 'revoke', seq: p.seq });
      }
    } else if (typ === 'af-cmd+jws') {
      const p = decoded.payload as unknown as CommandPayload;
      if (p.action === 'unlock') {
        engine.endedSessions.add(p.sessionId);
        engine.activeLocks.delete(p.sessionId);
      } else if (p.action === 'lock' && p.exp) {
        if (!engine.endedSessions.has(p.sessionId)) {
          if (p.exp > Date.now()) {
            engine.activeLocks.set(p.sessionId, p);
          } else {
            engine.hadExpiredLock = true;
          }
        }
      }
    }
  }, []);

  // Conexión WebSocket independiente del enrolamiento (alternar Modo Avión no re-enrola)
  useEffect(() => {
    const targetKey = `${schoolId}:${studentId}`;
    if (!studentId || !device || enrolledFor !== targetKey) return;

    const myGen = ++connGenRef.current;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (isAirplaneMode) {
      setWsStatus('offline');
      setWsNotice('Modo avión activo: el teléfono sigue evaluando el bloqueo localmente sin red.');
      recompute(false);
      return;
    }

    setWsStatus('connecting');
    setWsNotice(null);
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    let heartbeatTimer: number | null = null;

    ws.onmessage = async (event) => {
      if (connGenRef.current !== myGen) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'challenge' && typeof msg.nonce === 'string') {
          const sig = await signText(device.keyPair.privateKey, `af-ws-auth:v1:${msg.nonce}`);
          if (ws.readyState === WebSocket.OPEN && connGenRef.current === myGen) {
            ws.send(JSON.stringify({ type: 'auth', deviceId: device.kid, sig }));
          }
        } else if (msg.type === 'sync' && Array.isArray(msg.tokens)) {
          setWsStatus('connected');
          // Sincroniza hora firmada con nonce criptográfico (>= 16 bytes base64url)
          const timeRes = await api<{ ok: boolean; token?: string; t?: number }>('/time-sync', {
            body: { schoolId, nonce: randomNonce(16) },
          });
          if (connGenRef.current !== myGen) return;
          engineRef.current.clockQuality = timeRes.data.ok ? 'synced' : 'degraded';
          engineRef.current.lastSyncAt = timeRes.data.ok ? Date.now() : engineRef.current.lastSyncAt;
          if (timeRes.data.token) {
            setReceivedTokens((prev) => [timeRes.data.token!, ...prev.filter((t) => t !== timeRes.data.token)].slice(0, 14));
          }
          msg.tokens.forEach((t: unknown) => {
            if (typeof t === 'string') ingestToken(t);
          });
          recompute(true);

          // Heartbeat cada 30 s para que el tablero del docente no muestre "Sin conexión"
          heartbeatTimer = window.setInterval(() => {
            if (connGenRef.current === myGen && ws.readyState === WebSocket.OPEN) {
              recompute(true);
            }
          }, 30_000);
        } else if (msg.type === 'token' && typeof msg.token === 'string') {
          ingestToken(msg.token);
          recompute(true);
        }
      } catch (err) {
        console.error('Error procesando mensaje WS en simulador:', err);
      }
    };

    ws.onerror = () => {
      if (connGenRef.current !== myGen) return;
      setWsStatus('error');
      setWsNotice('No se pudo establecer el WebSocket con el servidor.');
    };

    ws.onclose = (event) => {
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (connGenRef.current !== myGen) return;
      if (event.code === 4001 || event.code === 4004) {
        localStorage.removeItem(`af_sim_enrolled_${schoolId}_${studentId}`);
        setWsStatus('error');
        setWsNotice(
          event.code === 4004
            ? 'Este teléfono fue revocado por un nuevo QR. Tocá "Re-enrolar" para volver a vincularlo.'
            : 'La clave ya no está enrolada en el servidor (¿se reinició la base?). Tocá "Re-enrolar".',
        );
      } else if (event.code === 4005) {
        setWsStatus('offline');
        setWsNotice('Otra pestaña abrió la conexión de este mismo alumno.');
      } else if (!isAirplaneMode) {
        setWsStatus('offline');
      }
    };

    return () => {
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      ws.close();
    };
  }, [schoolId, studentId, device, enrolledFor, isAirplaneMode, reconnectTick, ingestToken, recompute]);

  // Propagar cambio de falla de plataforma simulada (p.ej. ACCESSIBILITY_OFF) inmediatamente
  useEffect(() => {
    engineRef.current.platformFault = platformFault;
    recompute(true);
  }, [platformFault, recompute]);

  // Re-evaluación periódica y cuenta regresiva precisa
  useEffect(() => {
    const tick = () => {
      const snap = evaluateEngine(engineRef.current, Date.now());
      setDecision(snap);
      if (snap.locked && snap.lockedUntil) {
        const diff = Math.max(0, snap.lockedUntil - Date.now());
        if (diff === 0) {
          setCountdown('00:00');
          recompute(true);
        } else {
          const m = Math.floor(diff / 60_000);
          const s = Math.floor((diff % 60_000) / 1000);
          setCountdown(`${m}m ${String(s).padStart(2, '0')}s`);
        }
      } else {
        setCountdown('—');
        sendAck(snap, false);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [recompute, sendAck]);

  const currentAlias = studentId ? aliasOf(schoolId, studentId) ?? 'Sin alias local' : '—';
  const isPlatformOff = platformFault !== 'none';

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Barra superior del simulador */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-foco-600 text-white flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-navy-900 tracking-tight">
                  Simulador del Teléfono Alumno
                </h2>
                <Badge
                  tone={
                    wsStatus === 'connected'
                      ? 'success'
                      : wsStatus === 'offline'
                        ? 'warning'
                        : wsStatus === 'error'
                          ? 'danger'
                          : 'neutral'
                  }
                  dot
                >
                  {wsStatus === 'connected'
                    ? 'Conectado (WS)'
                    : wsStatus === 'connecting'
                      ? 'Conectando…'
                      : wsStatus === 'offline'
                        ? isAirplaneMode
                          ? 'Modo avión'
                          : 'Desconectado'
                        : wsStatus === 'error'
                          ? 'Error'
                          : 'Iniciando'}
                </Badge>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Alumno: <strong>{currentAlias}</strong> · Dispositivo:{' '}
                <span className="font-mono text-navy-900">{device ? `${device.kid.slice(0, 12)}…` : '—'}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {students.length > 0 && (
              <Select
                aria-label="Seleccionar alumno a simular"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className="w-auto min-w-[180px] py-1.5 min-h-9 text-xs"
              >
                {students.map((s) => (
                  <option key={s.studentId} value={s.studentId}>
                    {aliasOf(schoolId, s.studentId) ?? s.studentId.slice(0, 12) + '…'}
                  </option>
                ))}
              </Select>
            )}

            <Button
              size="sm"
              variant={isAirplaneMode ? 'accent' : 'outline'}
              onClick={() => setIsAirplaneMode((v) => !v)}
              icon={isAirplaneMode ? <WifiOff className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
              aria-pressed={isAirplaneMode}
            >
              {isAirplaneMode ? 'Modo avión activo' : 'Modo avión'}
            </Button>

            <Button
              size="sm"
              variant="secondary"
              disabled={isAirplaneMode}
              onClick={() => setReconnectTick((t) => t + 1)}
              icon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Reconectar
            </Button>

            <Button
              size="sm"
              variant="outline"
              disabled={!studentId}
              onClick={() => studentId && enrollDeviceFor(studentId, true).catch((err) => setEnrollError(err.message))}
            >
              Re-enrolar
            </Button>
          </div>
        </div>
      </Card>

      {enrollError && (
        <Alert tone="error" title="Error de enrolamiento del simulador">
          {enrollError}
        </Alert>
      )}

      {wsNotice && (
        <Alert tone={wsStatus === 'error' ? 'error' : 'info'} onDismiss={() => setWsNotice(null)}>
          {wsNotice}
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Marco del teléfono */}
        <div className="lg:col-span-5 flex justify-center">
          <div
            className="w-full max-w-[320px] min-h-[590px] sm:h-[620px] bg-navy-950 rounded-[44px] p-3 border-[5px] border-slate-700 shadow-[var(--shadow-phone)] relative flex flex-col"
            role="region"
            aria-label="Vista previa del teléfono del alumno"
          >
            {/* Cámara / notch */}
            <div className="w-32 h-5 bg-slate-800 rounded-b-2xl mx-auto absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center gap-2" aria-hidden="true">
              <div className="w-8 h-1.5 rounded-full bg-slate-900" />
              <div className="w-2.5 h-2.5 rounded-full bg-slate-950 ring-1 ring-slate-700" />
            </div>

            {/* Pantalla */}
            <div className="flex-1 rounded-[32px] overflow-hidden bg-slate-950 flex flex-col relative">
              {/* Barra de estado */}
              <div className="h-8 px-5 pt-2 flex items-center justify-between text-[11px] font-semibold text-white/90 z-10 tabular-nums shrink-0"
                   style={{ backgroundColor: decision.locked ? '#021436' : isPlatformOff ? '#78350f' : '#042052' }}>
                <span>{phoneClock}</span>
                <div className="flex items-center gap-1.5">
                  {isAirplaneMode ? (
                    <WifiOff className="w-3.5 h-3.5 text-amber-300" aria-label="Sin conexión" />
                  ) : (
                    <Wifi className={`w-3.5 h-3.5 ${wsStatus === 'connected' ? 'text-emerald-300' : 'text-slate-400'}`} aria-label="Conectado" />
                  )}
                  <span className="text-[10px]">98%</span>
                </div>
              </div>

              {decision.locked ? (
                /* Pantalla de pausa / bloqueo */
                <div className="flex-1 bg-gradient-to-b from-navy-950 via-navy-900 to-navy-950 p-5 flex flex-col justify-between items-center text-center text-white">
                  <div className="w-full flex flex-col items-center pt-5">
                    <div className="w-18 h-18 rounded-full bg-rose-500/15 border-2 border-rose-400 flex items-center justify-center mb-3.5" aria-hidden="true">
                      <Lock className="w-9 h-9 text-rose-300" />
                    </div>
                    <h3 className="font-bold text-lg tracking-tight">Teléfono en pausa</h3>
                    <p className="text-navy-100 text-xs mt-1 px-2 leading-relaxed">
                      Clase en curso con autorización vigente de tus tutores y orden del docente.
                    </p>

                    <div className="w-full mt-5 bg-white/10 border border-white/15 rounded-2xl p-4">
                      <span className="text-[10px] font-bold text-foco-300 uppercase tracking-wider">
                        Tiempo restante
                      </span>
                      <div className="text-3xl font-extrabold text-white mt-1 tabular-nums">
                        {countdown}
                      </div>
                      {decision.lockedUntil && (
                        <span className="text-[11px] text-navy-200 mt-1 block tabular-nums">
                          Se libera a las {formatTimeShort(decision.lockedUntil)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="w-full space-y-2.5 pb-1">
                    {emergencyNotice && (
                      <div className="p-2.5 rounded-xl bg-white text-navy-950 text-[11px] text-left flex items-start gap-2 shadow-lg">
                        <PhoneCall className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="flex-1">
                          <strong>Marcador de emergencia simulado:</strong> el 911 y el teléfono siempre quedan exentos del bloqueo.
                        </div>
                        <button type="button" onClick={() => setEmergencyNotice(false)} aria-label="Cerrar aviso">
                          <X className="w-3.5 h-3.5 text-slate-500" />
                        </button>
                      </div>
                    )}
                    <p className="p-2 rounded-xl bg-white/5 border border-white/10 text-[10px] text-navy-100 leading-snug">
                      La escuela no accede a tus mensajes, fotos, ubicación ni historial.
                    </p>
                    <button
                      type="button"
                      onClick={() => setEmergencyNotice(true)}
                      className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md"
                    >
                      <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Llamada de emergencia (911)</span>
                    </button>
                  </div>
                </div>
              ) : isPlatformOff ? (
                /* Pantalla de alerta de plataforma desactivada */
                <div className="flex-1 bg-amber-50 p-5 flex flex-col justify-between text-amber-950">
                  <div className="pt-5 space-y-4 text-center">
                    <div className="w-16 h-16 rounded-2xl bg-amber-200 text-amber-900 mx-auto flex items-center justify-center" aria-hidden="true">
                      <ShieldAlert className="w-9 h-9" />
                    </div>
                    <div>
                      <h3 className="font-bold text-base">Protección desactivada</h3>
                      <p className="font-mono text-[11px] font-bold text-amber-900 bg-amber-200/70 inline-block px-2 py-0.5 rounded mt-1">
                        {platformFault}
                      </p>
                      <p className="text-xs text-amber-900 mt-2 leading-relaxed">
                        El teléfono no puede aplicar pausas y ya informó este estado al panel del docente.
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="navy"
                    fullWidth
                    onClick={() => setPlatformFault('none')}
                  >
                    Reactivar protección simulada
                  </Button>
                </div>
              ) : (
                /* Pantalla libre */
                <div className="flex-1 bg-surface p-4 flex flex-col justify-between">
                  <div className="pt-4 space-y-3.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 p-1 flex items-center justify-center shadow-2xs">
                          <img src={logoMark} alt="Aula Foco" className="w-full h-full object-contain" />
                        </div>
                        <div>
                          <h3 className="font-bold text-xs text-navy-900 leading-tight">Aula Foco</h3>
                          <span className="text-[10px] text-slate-600">Decisión local</span>
                        </div>
                      </div>
                      <Badge tone={decision.hasTutorRevoke ? 'purple' : 'success'} dot>
                        {decision.hasTutorRevoke ? 'Libre · Revocado' : 'Libre'}
                      </Badge>
                    </div>

                    <div className="p-3.5 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-2 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Estado</span>
                        <span className="font-bold text-navy-900 text-right">{reasonLabel(decision.reason)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Código</span>
                        <span className="font-mono text-[11px] text-slate-700">{decision.reason}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Reloj</span>
                        <span className={`font-semibold text-[11px] ${
                          decision.clockQuality === 'synced' ? 'text-emerald-700' : 'text-amber-700'
                        }`}>
                          {timeQualityLabel(decision.clockQuality)}
                        </span>
                      </div>
                    </div>

                    <div className="p-3 bg-navy-50 border border-navy-200 rounded-2xl text-[11px] text-navy-900 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">Llave 1 · Tutor</span>
                        <span className="font-bold">
                          {decision.hasTutorRevoke
                            ? 'Revocado'
                            : decision.hasTutorGrant
                              ? decision.inAuthorizedWindow
                                ? 'En horario'
                                : 'Fuera horario'
                              : 'Pendiente'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">Llave 2 · Docente</span>
                        <span className="font-bold">{decision.hasTeacherLock ? 'Orden activa' : 'Libre'}</span>
                      </div>
                    </div>
                  </div>

                  <p className="text-center text-[10px] text-slate-500 px-2 pb-1 leading-relaxed">
                    El teléfono solo se pausa cuando coinciden consentimiento vigente, ventana horaria y orden docente.
                  </p>
                </div>
              )}
            </div>

            <div className="w-24 h-1 bg-slate-600 rounded-full mx-auto mt-2.5" aria-hidden="true" />
          </div>
        </div>

        {/* Panel técnico derecho */}
        <div className="lg:col-span-7 space-y-5">
          <Card className="p-5 sm:p-6 space-y-4">
            <CardHeader
              icon={<Shield className="w-5 h-5" />}
              title="Evaluación de las Dos Llaves"
              subtitle="El simulador evalúa el estado localmente en el navegador para pruebas; en el APK Android la verificación criptográfica estricta vive en core-kotlin."
              iconBg="bg-navy-50 text-navy-900"
            />

            <div className="space-y-2.5">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {decision.hasTutorRevoke ? (
                    <ShieldBan className="w-4 h-4 text-purple-700 shrink-0" aria-hidden="true" />
                  ) : decision.hasTutorGrant ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                  )}
                  <div className="text-xs">
                    <p className="font-bold text-navy-900">Llave 1 — Consentimiento del tutor</p>
                    <p className="text-slate-600">Declaración ES256 con ventanas horarias y secuencia monotónica.</p>
                  </div>
                </div>
                {decision.hasTutorRevoke ? (
                  <Badge tone="purple">REVOCADO</Badge>
                ) : decision.hasTutorGrant && decision.inAuthorizedWindow ? (
                  <Badge tone="success">AUTORIZADO (EN HORARIO)</Badge>
                ) : decision.hasTutorGrant ? (
                  <Badge tone="warning">FUERA DE HORARIO</Badge>
                ) : (
                  <Badge tone="neutral">PENDIENTE</Badge>
                )}
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Lock className={`w-4 h-4 shrink-0 ${decision.hasTeacherLock ? 'text-rose-700' : 'text-slate-500'}`} aria-hidden="true" />
                  <div className="text-xs">
                    <p className="font-bold text-navy-900">Llave 2 — Orden del docente</p>
                    <p className="text-slate-600">
                      {decision.activeSessionId
                        ? `Sesión ${decision.activeSessionId}${decision.lockedUntil ? ` · expira ${formatTimeShort(decision.lockedUntil)}` : ''}`
                        : 'Sin orden de bloqueo vigente.'}
                    </p>
                  </div>
                </div>
                <Badge tone={decision.hasTeacherLock ? 'danger' : 'neutral'}>
                  {decision.hasTeacherLock ? 'ORDEN ACTIVA' : 'SIN ORDEN'}
                </Badge>
              </div>
            </div>

            {/* Simulador de fallas de plataforma (ACCESSIBILITY_OFF, etc.) */}
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <p className="text-xs font-bold text-navy-900 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-foco-700" aria-hidden="true" />
                Probar alertas de plataforma (visible en el panel docente)
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant={platformFault === 'none' ? 'navy' : 'outline'}
                  onClick={() => setPlatformFault('none')}
                >
                  Normal
                </Button>
                {PLATFORM_OFF_REASONS.map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={platformFault === r ? 'accent' : 'outline'}
                    onClick={() => setPlatformFault(r)}
                    className="font-mono text-[11px]"
                  >
                    {r}
                  </Button>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                <strong>Prueba sin conexión:</strong> activá <strong>Modo avión</strong> con el teléfono bloqueado para comprobar que la pausa y la cuenta regresiva siguen localmente sin depender del servidor.
              </p>
            </div>
          </Card>

          <Card className="p-5 sm:p-6 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Tokens JWS recibidos ({receivedTokens.length})
            </h4>
            {receivedTokens.length === 0 ? (
              <p className="text-xs text-slate-500">Esperando mensajes firmados desde el WebSocket…</p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {receivedTokens.map((t) => {
                  const info = summarizeToken(t);
                  const isSel = selectedToken === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setSelectedToken(isSel ? null : t)}
                      className={`w-full text-left px-3 py-2 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 transition-colors ${
                        isSel
                          ? 'bg-navy-50 border-navy-300'
                          : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span className="font-bold text-navy-900">{info.type}</span>
                      <span className="font-mono text-[11px] text-slate-600 truncate">{info.detail}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {selectedToken && (
            <TokenInspector token={selectedToken} title="Inspección del token seleccionado" defaultOpen />
          )}
        </div>
      </div>
    </div>
  );
}
