import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  ArrowRight,
  Clock,
  GraduationCap,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Unlock,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  getOrCreateRoleKey,
  randomId,
  sameEcPublicJwk,
  signJwsInBrowser,
  type StoredKeyInfo,
} from '../crypto.ts';
import {
  adminApi,
  api,
  isValidId,
  operatorApi,
  type ClassroomItem,
  type ClassroomStatusResponse,
  type StudentAck,
} from '../api.ts';
import { aliasOf } from '../aliases.ts';
import { decodeJws, type ClassroomRosterPayload } from '../jws.ts';
import {
  classifyAck,
  formatRelativeTime,
  formatThresholdLabel,
  formatTimeShort,
  STALE_ACK_MS,
  timeQualityLabel,
  type StatusCategory,
} from '../status.ts';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  CopyButton,
  EmptyState,
  FieldHint,
  Input,
  Label,
  Select,
  StatusBadge,
  Stepper,
  type AlertTone,
  type StepItem,
} from '../components/ui.tsx';
import { TokenInspector } from '../components/TokenInspector.tsx';

const POLL_INTERVAL_MS = 4000;
const DURATION_OPTIONS = [15, 45, 80, 120] as const;

type FilterKey = 'all' | 'locked' | 'free' | 'platform_off' | 'revoked' | 'offline';

function sessionKeyFor(schoolId: string, classroomId: string) {
  return `af_active_session_${schoolId}_${classroomId}`;
}

export function TeacherView({
  schoolId,
  onNavigate,
}: {
  schoolId: string;
  onNavigate?: (tab: 'admin' | 'tutor' | 'teacher' | 'simulator') => void;
}) {
  const [tid, setTid] = useState('docente-carlos');
  const [debouncedTid, setDebouncedTid] = useState('docente-carlos');
  const [classrooms, setClassrooms] = useState<ClassroomItem[]>([]);
  const [classroomId, setClassroomId] = useState('aula-101');
  const [debouncedCid, setDebouncedCid] = useState('aula-101');
  const [manualClassroom, setManualClassroom] = useState(false);

  const [keyInfo, setKeyInfo] = useState<StoredKeyInfo | null>(null);
  const [loadingKey, setLoadingKey] = useState(true);

  const [rosterVersion, setRosterVersion] = useState<number | null>(null);
  const [isLinked, setIsLinked] = useState(false);
  const [keyMismatch, setKeyMismatch] = useState(false);
  const [checkingRoster, setCheckingRoster] = useState(false);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(() =>
    localStorage.getItem(sessionKeyFor(schoolId, 'aula-101')),
  );
  const [serverSessionActive, setServerSessionActive] = useState<boolean | null>(null);
  const [noSignalThresholdMs, setNoSignalThresholdMs] = useState<number>(STALE_ACK_MS);
  const [durationMinutes, setDurationMinutes] = useState<number>(80);

  const [studentsStatus, setStudentsStatus] = useState<StudentAck[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [isPollingPaused, setIsPollingPaused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [busy, setBusy] = useState<null | 'register' | 'lock' | 'unlock'>(null);
  const [msg, setMsg] = useState<{ text: string; tone: AlertTone } | null>(null);
  const [lastCmdToken, setLastCmdToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const cleanTid = tid.trim();
  const cleanCid = classroomId.trim();
  const tidValid = isValidId(cleanTid);
  const cidValid = isValidId(cleanCid);
  const statusReqRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedTid(cleanTid), 400);
    return () => window.clearTimeout(t);
  }, [cleanTid]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedCid(cleanCid), 350);
    return () => window.clearTimeout(t);
  }, [cleanCid]);

  // Reloj local para actualizar "hace X s" y umbral de "Sin conexión" (> 2 min)
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  // Carga clave docente separada por rol (debounced y con cancelación para evitar carreras/claves basura al tipear)
  useEffect(() => {
    if (!isValidId(debouncedTid)) {
      setKeyInfo(null);
      setLoadingKey(false);
      return;
    }
    let cancelled = false;
    setLoadingKey(true);
    getOrCreateRoleKey('teacher', debouncedTid)
      .then((info) => {
        if (!cancelled) {
          setKeyInfo(info);
          setLoadingKey(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error(err);
          setKeyInfo(null);
          setLoadingKey(false);
          setMsg({ text: 'No se pudo generar la clave ES256 en este navegador.', tone: 'error' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedTid]);

  // Carga aulas de la escuela
  const loadClassrooms = useCallback(async () => {
    const res = await api<{ ok: boolean; classrooms?: ClassroomItem[] }>(`/schools/${schoolId}/classrooms`);
    if (res.data.ok && res.data.classrooms) {
      setClassrooms(res.data.classrooms);
      if (res.data.classrooms.length > 0) {
        setClassroomId((prev) =>
          prev && res.data.classrooms!.some((c) => c.classroom_id === prev)
            ? prev
            : res.data.classrooms![0].classroom_id,
        );
      }
    }
  }, [schoolId]);

  useEffect(() => {
    loadClassrooms();
  }, [loadClassrooms]);

  // Carga sesión activa guardada por escuela y aula
  useEffect(() => {
    if (cleanCid) {
      setActiveSessionId(localStorage.getItem(sessionKeyFor(schoolId, cleanCid)));
    } else {
      setActiveSessionId(null);
    }
    setServerSessionActive(null);
    setStudentsStatus([]);
    setNoSignalThresholdMs(STALE_ACK_MS);
    setAuthError(null);
  }, [schoolId, cleanCid]);

  // Verifica en el padrón público si la clave actual del docente está vinculada ANTES de pedir sesión.
  const checkRoster = useCallback(async () => {
    if (!isValidId(debouncedCid) || !isValidId(debouncedTid) || !keyInfo || debouncedTid !== cleanTid || debouncedCid !== cleanCid) {
      setIsLinked(false);
      setKeyMismatch(false);
      setRosterVersion(null);
      return;
    }
    setCheckingRoster(true);
    const res = await api<{ ok: boolean; token?: string }>(`/schools/${schoolId}/classrooms/${debouncedCid}/roster`);
    if (res.data.ok && res.data.token) {
      const decoded = decodeJws<ClassroomRosterPayload>(res.data.token);
      if (decoded) {
        setRosterVersion(decoded.payload.version);
        const found = decoded.payload.teachers.find((t) => t.tid === debouncedTid);
        const matches = found ? sameEcPublicJwk(found.jwk, keyInfo.publicJwk) : false;
        setIsLinked(matches);
        setKeyMismatch(Boolean(found && !matches));
        setCheckingRoster(false);
        return;
      }
    }
    setRosterVersion(null);
    setIsLinked(false);
    setKeyMismatch(false);
    setCheckingRoster(false);
  }, [schoolId, debouncedCid, debouncedTid, cleanCid, cleanTid, keyInfo]);

  useEffect(() => {
    checkRoster();
  }, [checkRoster]);

  const fetchClassroomStatus = useCallback(async (manual = false) => {
    if (!keyInfo || !isLinked || !cidValid || !tidValid) return;
    statusReqRef.current?.abort();
    const controller = new AbortController();
    statusReqRef.current = controller;
    if (manual) setRefreshing(true);

    try {
      const res = await operatorApi<ClassroomStatusResponse>(
        `/schools/${schoolId}/classrooms/${cleanCid}/status`,
        {
          role: 'teacher',
          schoolId,
          scopeId: cleanCid,
          subjectId: cleanTid,
          privateKey: keyInfo.keyPair.privateKey,
          kid: keyInfo.kid,
        },
        { signal: controller.signal },
      );

      if (res.data.ok && res.data.acks) {
        setStudentsStatus(res.data.acks);
        if (typeof res.data.sessionActive === 'boolean') {
          setServerSessionActive(res.data.sessionActive);
        }
        if (typeof res.data.noSignalThresholdMs === 'number' && res.data.noSignalThresholdMs > 0) {
          setNoSignalThresholdMs(res.data.noSignalThresholdMs);
        }
        setLastUpdatedAt(Date.now());
        setNowTick(Date.now());
        setAuthError(null);
      } else if (res.status === 403 || res.status === 401) {
        setIsLinked(false);
        setServerSessionActive(null);
        setAuthError(res.data.error ?? 'Tu clave no tiene sesión autorizada para esta aula. Volvé a vincularla.');
      } else if (res.status === 429) {
        setAuthError('Demasiadas consultas seguidas. Pausando brevemente la actualización automática.');
        setIsPollingPaused(true);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setIsLinked(false);
      setServerSessionActive(null);
      setAuthError(err instanceof Error ? err.message : 'No se pudo autenticar la sesión docente.');
    } finally {
      if (manual) setRefreshing(false);
    }
  }, [schoolId, cleanCid, cleanTid, cidValid, tidValid, keyInfo, isLinked]);

  // Polling inteligente: cada 4 s, solo vinculado, sin pausa, y pausa si la pestaña está oculta.
  useEffect(() => {
    if (!keyInfo || !isLinked || isPollingPaused) return;
    fetchClassroomStatus();

    const interval = window.setInterval(() => {
      if (!document.hidden) fetchClassroomStatus();
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (!document.hidden) fetchClassroomStatus();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      statusReqRef.current?.abort();
    };
  }, [keyInfo, isLinked, isPollingPaused, fetchClassroomStatus]);

  async function handleRegisterTeacher() {
    if (!keyInfo || !tidValid || !cidValid) return;
    setMsg(null);
    setAuthError(null);
    setBusy('register');
    try {
      const res = await adminApi<{ ok: boolean; error?: string }>(
        `/schools/${schoolId}/classrooms/${cleanCid}/teachers`,
        { schoolId, body: { tid: cleanTid, publicJwk: keyInfo.publicJwk } },
      );
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          res.data.error ??
            'Requiere acceso de administración. Ingresá el token maestro o iniciá sesión en "Paso 1 · Escuela → Acceso de administración".',
        );
      }
      if (!res.data.ok) throw new Error(res.data.error ?? 'No se pudo vincular la clave al aula.');
      setIsLinked(true);
      setKeyMismatch(false);
      setIsPollingPaused(false);
      setMsg({
        text: `Clave de "${cleanTid}" vinculada al aula ${cleanCid}. Ya podés controlar y monitorear el salón.`,
        tone: 'success',
      });
      await checkRoster();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al vincular clave docente.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function sendCommand(payload: Record<string, unknown>) {
    const token = await signJwsInBrowser('af-cmd+jws', keyInfo!.kid, payload, keyInfo!.keyPair.privateKey);
    setLastCmdToken(token);
    return operatorApi<{ ok: boolean; error?: string }>(
      '/commands',
      {
        role: 'teacher',
        schoolId,
        scopeId: cleanCid,
        subjectId: cleanTid,
        privateKey: keyInfo!.keyPair.privateKey,
        kid: keyInfo!.kid,
      },
      { body: { token } },
    );
  }

  async function handleLock() {
    if (!keyInfo || !isLinked) return;
    setMsg(null);
    setBusy('lock');
    try {
      const now = Date.now();
      const sessionId = randomId('sesion');
      const cmdId = randomId('cmd');
      const exp = now + durationMinutes * 60_000;

      const { data } = await sendCommand(
        { v: 1, cmdId, schoolId, classroomId: cleanCid, tid: cleanTid, action: 'lock', sessionId, iat: now, exp },
      );
      if (!data.ok) throw new Error(data.error ?? 'El servidor rechazó la orden de bloqueo.');
      setActiveSessionId(sessionId);
      localStorage.setItem(sessionKeyFor(schoolId, cleanCid), sessionId);
      setMsg({
        text: `Orden de bloqueo enviada por ${durationMinutes} min (hasta las ${formatTimeShort(exp)}). Sesión: ${sessionId}.`,
        tone: 'success',
      });
      await fetchClassroomStatus();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error enviando orden de bloqueo.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function handleUnlock() {
    if (!keyInfo || !isLinked) return;
    setMsg(null);
    setBusy('unlock');
    try {
      const sessionId = activeSessionId ?? 'sesion-default';
      const cmdId = randomId('cmd');
      const now = Date.now();

      const { data } = await sendCommand(
        { v: 1, cmdId, schoolId, classroomId: cleanCid, tid: cleanTid, action: 'unlock', sessionId, iat: now },
      );
      if (!data.ok) throw new Error(data.error ?? 'El servidor rechazó la orden de desbloqueo.');
      setActiveSessionId(null);
      localStorage.removeItem(sessionKeyFor(schoolId, cleanCid));
      setMsg({
        text: `Orden de desbloqueo transmitida para la sesión ${sessionId}. Los teléfonos del aula se liberan de inmediato.`,
        tone: 'success',
      });
      await fetchClassroomStatus();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error enviando orden de desbloqueo.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  // Clasificación de cada alumno y conteos para KPIs
  const enrichedStudents = useMemo(() => {
    return studentsStatus.map((ack) => ({
      ack,
      alias: aliasOf(schoolId, ack.studentId),
      status: classifyAck(ack, nowTick, noSignalThresholdMs),
    }));
  }, [studentsStatus, schoolId, nowTick, noSignalThresholdMs]);

  const thresholdLabel = formatThresholdLabel(noSignalThresholdMs);
  const isSessionActive = serverSessionActive === true || (serverSessionActive === null && Boolean(activeSessionId));

  const counts = useMemo(() => {
    const map: Record<StatusCategory, number> = {
      locked: 0,
      free: 0,
      platform_off: 0,
      revoked: 0,
      offline: 0,
      unenrolled: 0,
      blocked_by_policy: 0,
    };
    for (const item of enrichedStudents) {
      map[item.status.category]++;
    }
    return {
      total: enrichedStudents.length,
      locked: map.locked,
      free: map.free + map.blocked_by_policy,
      platformOff: map.platform_off,
      revoked: map.revoked,
      offline: map.offline + map.unenrolled,
    };
  }, [enrichedStudents]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedStudents.filter(({ ack, alias, status }) => {
      if (filter !== 'all') {
        if (filter === 'free' && !(status.category === 'free' || status.category === 'blocked_by_policy')) return false;
        if (filter === 'offline' && !(status.category === 'offline' || status.category === 'unenrolled')) return false;
        if (filter !== 'free' && filter !== 'offline' && status.category !== filter) return false;
      }
      if (!q) return true;
      return (alias ?? '').toLowerCase().includes(q) || ack.studentId.toLowerCase().includes(q);
    });
  }, [enrichedStudents, filter, searchQuery]);

  const currentClassroomName = classrooms.find((c) => c.classroom_id === cleanCid)?.name ?? cleanCid;

  const steps: StepItem[] = [
    {
      label: 'Elegir aula e ID docente',
      detail: cidValid ? `${currentClassroomName}` : 'Seleccioná un aula',
      status: cidValid && tidValid ? 'done' : 'active',
    },
    {
      label: 'Vincular clave al aula',
      detail: isLinked ? `Vinculado${rosterVersion ? ` (v${rosterVersion})` : ''}` : 'Registrar JWK en el padrón',
      status: isLinked ? 'done' : cidValid && tidValid ? 'active' : 'pending',
    },
    {
      label: 'Controlar y monitorear',
      detail: counts.total > 0 ? `${counts.total} ${counts.total === 1 ? 'alumno' : 'alumnos'} en el aula` : 'Bloquear / desbloquear',
      status: isSessionActive ? 'done' : isLinked ? 'active' : 'pending',
    },
  ];

  const kpis: Array<{
    key: FilterKey;
    label: string;
    value: number;
    icon: React.ReactNode;
    accent: string;
    activeRing: string;
  }> = [
    {
      key: 'all',
      label: 'Total',
      value: counts.total,
      icon: <Users className="w-4 h-4" />,
      accent: 'text-navy-900 bg-navy-50',
      activeRing: 'border-navy-700 ring-2 ring-navy-100',
    },
    {
      key: 'locked',
      label: 'Bloqueados',
      value: counts.locked,
      icon: <Lock className="w-4 h-4" />,
      accent: 'text-rose-800 bg-rose-50',
      activeRing: 'border-rose-600 ring-2 ring-rose-100',
    },
    {
      key: 'free',
      label: 'Libres',
      value: counts.free,
      icon: <ShieldCheck className="w-4 h-4" />,
      accent: 'text-emerald-800 bg-emerald-50',
      activeRing: 'border-emerald-600 ring-2 ring-emerald-100',
    },
    {
      key: 'platform_off',
      label: 'Sin protección',
      value: counts.platformOff,
      icon: <ShieldAlert className="w-4 h-4" />,
      accent: 'text-amber-900 bg-amber-100',
      activeRing: 'border-amber-600 ring-2 ring-amber-100',
    },
    {
      key: 'revoked',
      label: 'Revocados',
      value: counts.revoked,
      icon: <ShieldBan className="w-4 h-4" />,
      accent: 'text-purple-800 bg-purple-50',
      activeRing: 'border-purple-600 ring-2 ring-purple-100',
    },
    {
      key: 'offline',
      label: 'Sin señal',
      value: counts.offline,
      icon: <WifiOff className="w-4 h-4" />,
      accent: 'text-slate-700 bg-slate-100',
      activeRing: 'border-slate-600 ring-2 ring-slate-200',
    },
  ];

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Cabecera */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-navy-900 text-white flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-navy-900 tracking-tight">
                  Panel del Docente — Llave 2
                </h2>
                <Badge tone="navy">Control de aula</Badge>
                {isSessionActive && (
                  <Badge tone="danger" dot pulse>
                    {serverSessionActive === true ? 'Sesión activa en aula' : 'Sesión activa'}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                Emití órdenes firmadas de pausa temporal o desbloqueo para tu aula. Cada teléfono solo aplica el bloqueo si cuenta con consentimiento vigente del tutor.
              </p>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs flex flex-col gap-1 shrink-0">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold text-slate-700">Clave docente (ES256):</span>
              {keyInfo && <CopyButton text={keyInfo.kid} label="Copiar kid" size="xs" />}
            </div>
            <span className="font-mono text-[11px] text-navy-900">
              {loadingKey ? 'Generando clave…' : keyInfo ? `${keyInfo.kid.slice(0, 22)}…` : 'ID inválido'}
            </span>
          </div>
        </div>
      </Card>

      <Stepper steps={steps} ariaLabel="Pasos del docente" />

      {msg && (
        <Alert tone={msg.tone} onDismiss={() => setMsg(null)}>
          {msg.text}
        </Alert>
      )}

      {authError && (
        <Alert tone="warning" title="Atención de sesión">
          {authError}
        </Alert>
      )}

      {/* Vinculación de aula */}
      <Card className="p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <Label htmlFor="teacher-tid" required>ID opaco del docente (tid)</Label>
            <Input
              id="teacher-tid"
              value={tid}
              onChange={(e) => setTid(e.target.value)}
              hasError={tid.trim().length > 0 && !tidValid}
              placeholder="docente-carlos"
            />
            {tid.trim().length > 0 && !tidValid && <FieldHint error>Solo letras, números, - o _.</FieldHint>}
          </div>

          <div className="md:col-span-4">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor={manualClassroom ? 'teacher-cid-input' : 'teacher-cid-select'}
                className="text-xs font-semibold text-slate-700"
              >
                Aula <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => setManualClassroom((v) => !v)}
                className="text-xs font-semibold text-navy-700 hover:underline"
              >
                {manualClassroom ? 'Elegir lista' : 'Escribir ID'}
              </button>
            </div>
            {manualClassroom || classrooms.length === 0 ? (
              <Input
                id="teacher-cid-input"
                value={classroomId}
                onChange={(e) => setClassroomId(e.target.value)}
                hasError={classroomId.trim().length > 0 && !cidValid}
                placeholder="aula-101"
              />
            ) : (
              <Select
                id="teacher-cid-select"
                value={classroomId}
                onChange={(e) => setClassroomId(e.target.value)}
              >
                {classrooms.map((c) => (
                  <option key={c.classroom_id} value={c.classroom_id}>
                    {c.name} ({c.classroom_id})
                  </option>
                ))}
              </Select>
            )}
          </div>

          <div className="md:col-span-4 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">Estado en padrón:</span>
              {checkingRoster ? (
                <Badge tone="neutral">Verificando…</Badge>
              ) : isLinked ? (
                <Badge tone="success" dot>Vinculado{rosterVersion ? ` · v${rosterVersion}` : ''}</Badge>
              ) : keyMismatch ? (
                <Badge tone="danger" dot>Clave distinta</Badge>
              ) : (
                <Badge tone="warning" dot>Sin vincular</Badge>
              )}
            </div>
            <Button
              variant={isLinked ? 'secondary' : 'navy'}
              fullWidth
              loading={busy === 'register'}
              disabled={!keyInfo || !tidValid || !cidValid || debouncedTid !== cleanTid || debouncedCid !== cleanCid}
              onClick={handleRegisterTeacher}
              icon={<KeyRound className="w-4 h-4" />}
            >
              {isLinked ? 'Re-vincular mi clave al aula' : 'Vincular mi clave a esta aula'}
            </Button>
          </div>
        </div>
      </Card>

      {/* Controles principales de bloqueo / desbloqueo */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-rose-200 shadow-[var(--shadow-card)] p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-800 flex items-center justify-center shrink-0" aria-hidden="true">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-rose-950">Bloquear teléfonos del aula</h3>
                  <p className="text-xs text-slate-600">Solo aplica a alumnos con autorización vigente del tutor.</p>
                </div>
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                Duración de la pausa
              </span>
              <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Duración del bloqueo">
                {DURATION_OPTIONS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    role="radio"
                    aria-checked={durationMinutes === mins}
                    onClick={() => setDurationMinutes(mins)}
                    className={`py-2 px-2 rounded-lg text-xs font-bold border transition-colors tabular-nums ${
                      durationMinutes === mins
                        ? 'bg-rose-700 border-rose-700 text-white shadow-2xs'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-rose-50 hover:border-rose-200'
                    }`}
                  >
                    {mins} min
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Button
            variant="danger"
            size="lg"
            fullWidth
            loading={busy === 'lock'}
            disabled={!isLinked || !keyInfo}
            onClick={handleLock}
            icon={<Lock className="w-5 h-5" />}
          >
            Bloquear ahora ({durationMinutes} min)
          </Button>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200 shadow-[var(--shadow-card)] p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0" aria-hidden="true">
                <Unlock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-emerald-950">Desbloquear salón</h3>
                <p className="text-xs text-slate-600">Termina la sesión actual y libera todos los teléfonos al instante.</p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              {isSessionActive ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {serverSessionActive === true ? 'Sesión activa confirmada por el servidor' : 'Sesión activa registrada'}:
                  </span>
                  <span className="font-mono font-bold text-rose-800 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                    {activeSessionId ?? 'ACTIVA'}
                  </span>
                </div>
              ) : (
                <span className="text-slate-600">
                  No hay sesión de bloqueo activa para <strong>{cleanCid || 'esta aula'}</strong>.
                </span>
              )}
            </div>
          </div>

          <Button
            variant="success"
            size="lg"
            fullWidth
            loading={busy === 'unlock'}
            disabled={!isLinked || !keyInfo}
            onClick={handleUnlock}
            icon={<Unlock className="w-5 h-5" />}
          >
            Desbloquear salón
          </Button>
        </div>
      </div>

      {/* Tablero en vivo de alumnos */}
      <Card className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-navy-900">
                Estado en vivo — {currentClassroomName}
              </h3>
              {isSessionActive && (
                <Badge tone="danger" dot pulse>
                  Sesión activa
                </Badge>
              )}
              {isLinked ? (
                <Badge tone={isPollingPaused ? 'warning' : 'success'} dot>
                  {isPollingPaused
                    ? 'Pausado'
                    : lastUpdatedAt
                      ? `En vivo · ${formatRelativeTime(lastUpdatedAt, nowTick)}`
                      : 'Conectando…'}
                </Badge>
              ) : (
                <Badge tone="neutral">Sin vincular</Badge>
              )}
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Un teléfono enrolado sin latido ni acuse por más de{' '}
              <strong>{thresholdLabel.replace(/^>\s*/, '')}</strong> se marca automáticamente como{' '}
              <strong>Sin señal ({thresholdLabel})</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isLinked && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsPollingPaused((p) => !p)}
              >
                {isPollingPaused ? 'Reanudar auto' : 'Pausar auto'}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              loading={refreshing}
              disabled={!isLinked}
              onClick={() => fetchClassroomStatus(true)}
              icon={<RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />}
            >
              Actualizar
            </Button>
          </div>
        </div>

        {/* KPIs clicables como filtros */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5" role="group" aria-label="Filtrar alumnos por estado">
          {kpis.map((kpi) => {
            const active = filter === kpi.key;
            return (
              <button
                key={kpi.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(kpi.key)}
                className={`text-left p-3 rounded-xl border bg-white transition-all hover:border-slate-400 ${
                  active ? kpi.activeRing : 'border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${kpi.accent}`} aria-hidden="true">
                    {kpi.icon}
                  </span>
                  <span className="text-xl font-extrabold text-navy-900 tabular-nums">{kpi.value}</span>
                </div>
                <p className="text-[11px] font-semibold text-slate-600 mt-2 truncate">{kpi.label}</p>
              </button>
            );
          })}
        </div>

        {/* Buscador */}
        {studentsStatus.length > 0 && (
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por alias o seudónimo…"
              aria-label="Buscar alumno por alias o seudónimo"
              className="pl-9 py-2 text-xs min-h-9"
            />
          </div>
        )}

        {/* Contenido de tabla / tarjetas */}
        {!isLinked ? (
          <EmptyState
            icon={<KeyRound className="w-5 h-5" />}
            title="Vinculá tu clave para ver el estado del aula"
            description="Por seguridad, el backend solo entrega los acuses de los alumnos a un docente registrado en el padrón de esta aula."
          />
        ) : studentsStatus.length === 0 ? (
          <EmptyState
            icon={<Users className="w-5 h-5" />}
            title="Todavía no hay alumnos en esta aula"
            description="Asigná alumnos desde el panel de Escuela y abrí el Simulador Alumno para recibir acuses en tiempo real."
            action={
              onNavigate && (
                <div className="flex flex-wrap gap-2 justify-center">
                  <Button size="sm" variant="secondary" onClick={() => onNavigate('admin')}>
                    Ir a Escuela
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onNavigate('simulator')} icon={<ArrowRight className="w-3.5 h-3.5" />}>
                    Abrir Simulador
                  </Button>
                </div>
              )
            }
          />
        ) : filteredStudents.length === 0 ? (
          <EmptyState
            icon={<Search className="w-5 h-5" />}
            title="Ningún alumno coincide con el filtro"
            description="Probá limpiar la búsqueda o seleccionar la tarjeta Total."
            action={
              <Button size="sm" variant="outline" onClick={() => { setFilter('all'); setSearchQuery(''); }}>
                Mostrar todos
              </Button>
            }
          />
        ) : (
          <>
            {/* Escritorio: tabla */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-600 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Alumno</th>
                    <th className="py-3 px-4">Estado actual</th>
                    <th className="py-3 px-4">Detalle / Motivo</th>
                    <th className="py-3 px-4">Última señal / acuse</th>
                    <th className="py-3 px-4">Reloj</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredStudents.map(({ ack, alias, status }) => {
                    const lastSeen = ack.lastSeenAt ?? ack.updatedAt;
                    const rowTint =
                      status.category === 'locked'
                        ? 'bg-rose-50/40'
                        : status.category === 'platform_off'
                          ? 'bg-amber-50/60'
                          : status.category === 'revoked'
                            ? 'bg-purple-50/40'
                            : status.category === 'offline'
                              ? 'bg-slate-50/80'
                              : 'hover:bg-slate-50/70';
                    const showCode =
                      status.category === 'platform_off' ||
                      (status.category === 'offline' && ack.deviceEnrolled);
                    return (
                      <tr key={ack.studentId} className={`transition-colors ${rowTint}`}>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-navy-900 text-sm">
                            {alias ?? 'Sin alias local'}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono text-[11px] text-slate-500">{ack.studentId}</span>
                            <CopyButton text={ack.studentId} label="ID" size="xs" />
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge status={status} />
                          {showCode && (
                            <p
                              className={`font-mono text-[10px] font-semibold mt-1 ${
                                status.category === 'platform_off' ? 'text-amber-900' : 'text-slate-600'
                              }`}
                            >
                              {status.code}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 max-w-xs">
                          {ack.locked && ack.lockedUntil && status.category !== 'offline' ? (
                            <p className="font-semibold text-rose-800 tabular-nums">
                              Libera automáticamente a las {formatTimeShort(ack.lockedUntil)}
                            </p>
                          ) : (
                            <p>{status.detail}</p>
                          )}
                          {status.code === 'PROTECTION_DISABLED' && (
                            <p className="text-[11px] text-amber-900 mt-1">
                              Ayuda: pedile al alumno revisar Protección adicional / Accesibilidad en Ajustes de Android.
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          <div>{lastSeen ? formatRelativeTime(lastSeen, nowTick) : 'Sin señal'}</div>
                          {ack.connected === true ? (
                            <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">● En línea</div>
                          ) : ack.connected === false && ack.deviceEnrolled ? (
                            <div className="text-[10px] font-semibold text-slate-500 mt-0.5">○ Desconectado</div>
                          ) : null}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {timeQualityLabel(ack.quality)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Móvil: tarjetas compactas */}
            <div className="md:hidden space-y-2.5">
              {filteredStudents.map(({ ack, alias, status }) => {
                const lastSeen = ack.lastSeenAt ?? ack.updatedAt;
                const showCode =
                  status.category === 'platform_off' ||
                  (status.category === 'offline' && ack.deviceEnrolled);
                return (
                  <article
                    key={ack.studentId}
                    className={`p-3.5 rounded-xl border space-y-2.5 ${
                      status.category === 'locked'
                        ? 'bg-rose-50/50 border-rose-200'
                        : status.category === 'platform_off'
                          ? 'bg-amber-50/60 border-amber-300'
                          : status.category === 'revoked'
                            ? 'bg-purple-50/50 border-purple-200'
                            : status.category === 'offline'
                              ? 'bg-slate-50 border-slate-300'
                              : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col items-start gap-2">
                      <div className="w-full min-w-0">
                        <h4 className="font-bold text-sm text-navy-900 break-words">{alias ?? 'Sin alias local'}</h4>
                        <p className="font-mono text-[11px] text-slate-500 break-all">{ack.studentId}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={status} />
                        {showCode && (
                          <span
                            className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                              status.category === 'platform_off'
                                ? 'bg-amber-100/80 text-amber-950 border-amber-300'
                                : 'bg-white text-slate-600 border-slate-300'
                            }`}
                          >
                            {status.code}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 leading-snug">
                      {ack.locked && ack.lockedUntil && status.category !== 'offline' ? (
                        <span className="font-semibold text-rose-800 tabular-nums">
                          Libera automáticamente a las {formatTimeShort(ack.lockedUntil)}
                        </span>
                      ) : (
                        status.detail
                      )}
                    </p>
                    {status.code === 'PROTECTION_DISABLED' && (
                      <p className="text-[11px] text-amber-900 bg-amber-100/60 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        Pedile al alumno revisar Protección adicional / Accesibilidad en Ajustes de Android.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1.5 border-t border-slate-200/70">
                      <span className="tabular-nums">
                        Señal: {lastSeen ? formatRelativeTime(lastSeen, nowTick) : 'ninguna'}
                        {ack.connected === true
                          ? ' · En línea'
                          : ack.connected === false && ack.deviceEnrolled
                            ? ' · Desconectado'
                            : ''}
                      </span>
                      <span>Reloj: {timeQualityLabel(ack.quality)}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </Card>

      {lastCmdToken && <TokenInspector token={lastCmdToken} title="Última orden docente firmada (af-cmd+jws)" />}
    </div>
  );
}
