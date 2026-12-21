import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowRight,
  Clock,
  KeyRound,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import { getOrCreateRoleKey, sameEcPublicJwk, signJwsInBrowser, type StoredKeyInfo } from '../crypto.ts';
import { adminApi, api, demoStudentId, isValidId, operatorApi, type StudentItem } from '../api.ts';
import { aliasOf } from '../aliases.ts';
import { decodeJws, type GuardianRosterEntry, type GuardianRosterPayload } from '../jws.ts';
import { formatDateTimeShort } from '../status.ts';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  CopyButton,
  FieldHint,
  Input,
  Label,
  Select,
  Stepper,
  type AlertTone,
  type StepItem,
} from '../components/ui.tsx';
import { TokenInspector } from '../components/TokenInspector.tsx';

type WindowPreset = 'school' | 'now' | 'custom';

function seqStorageKey(schoolId: string, studentId: string, gid: string) {
  return `af_tutor_seq_${schoolId}_${studentId}_${gid}`;
}

function readStoredSeq(schoolId: string, studentId: string, gid: string): number {
  const raw = Number(localStorage.getItem(seqStorageKey(schoolId, studentId, gid)) ?? '0');
  return Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
}

function saveStoredSeq(schoolId: string, studentId: string, gid: string, seq: number) {
  localStorage.setItem(seqStorageKey(schoolId, studentId, gid), String(seq));
}

function stateStorageKey(schoolId: string, studentId: string, gid: string) {
  return `af_tutor_state_${schoolId}_${studentId}_${gid}`;
}

function deviceAdminStorageKey(schoolId: string, studentId: string) {
  return `af_tutor_device_admin_${schoolId}_${studentId}`;
}

function readDeviceAdminOptIn(schoolId: string, studentId: string): boolean {
  return localStorage.getItem(deviceAdminStorageKey(schoolId, studentId)) === '1';
}

function buildWindows(
  preset: WindowPreset,
  startHour: number,
  endHour: number,
): { windows: [number, number][]; validFrom: number; validUntil: number; summary: string; coversNow: boolean } {
  const now = Date.now();
  if (preset === 'now') {
    const start = now - 60_000;
    const end = now + 2 * 3_600_000;
    return {
      windows: [[start, end]],
      validFrom: start,
      validUntil: end + 60_000,
      summary: `Hoy ${formatDateTimeShort(now)} → ${formatDateTimeShort(end)} (ventana de prueba 2 h)`,
      coversNow: true,
    };
  }

  const sH = preset === 'school' ? 8 : startHour;
  const eH = preset === 'school' ? 13 : endHour;
  const base = new Date(now);
  const day = base.getDay(); // 0=dom, 6=sáb
  // Si es fin de semana, arranca el próximo lunes para que las ventanas no queden en el pasado.
  const diffToMonday = day === 0 ? 1 : day === 6 ? 2 : 1 - day;
  const monday = new Date(base);
  monday.setDate(base.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);

  const windows: [number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const start = new Date(monday);
    start.setDate(monday.getDate() + i);
    start.setHours(sH, 0, 0, 0);
    const end = new Date(monday);
    end.setDate(monday.getDate() + i);
    end.setHours(eH, 0, 0, 0);
    windows.push([start.getTime(), end.getTime()]);
  }

  const validFrom = windows[0][0] - 3_600_000;
  const validUntil = windows[windows.length - 1][1] + 3_600_000;
  const coversNow = windows.some(([s, e]) => now >= s && now <= e);
  const pad = (n: number) => String(n).padStart(2, '0');
  const weekendNote = day === 0 || day === 6 ? ' (próxima semana hábil)' : '';
  return {
    windows,
    validFrom,
    validUntil,
    summary: `Lun–Vie ${pad(sH)}:00–${pad(eH)}:00${weekendNote}`,
    coversNow,
  };
}

export function TutorView({
  schoolId,
  onNavigate,
}: {
  schoolId: string;
  onNavigate?: (tab: 'admin' | 'tutor' | 'teacher' | 'simulator') => void;
}) {
  const [gid, setGid] = useState('tutor-mama');
  const [debouncedGid, setDebouncedGid] = useState('tutor-mama');
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [studentId, setStudentId] = useState('');
  const [manualStudentMode, setManualStudentMode] = useState(false);

  const [keyInfo, setKeyInfo] = useState<StoredKeyInfo | null>(null);
  const [loadingKey, setLoadingKey] = useState(true);

  const [rosterEntries, setRosterEntries] = useState<GuardianRosterEntry[]>([]);
  const [rosterVersion, setRosterVersion] = useState<number | null>(null);
  const [loadingRoster, setLoadingRoster] = useState(false);

  const [seq, setSeq] = useState(0);
  const [lastDecision, setLastDecision] = useState<'granted' | 'revoked' | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const [preset, setPreset] = useState<WindowPreset>('school');
  const [customStartHour, setCustomStartHour] = useState(8);
  const [customEndHour, setCustomEndHour] = useState(13);

  const [busy, setBusy] = useState<null | 'register' | 'suspend' | 'grant' | 'revoke' | 'demo'>(null);
  const [msg, setMsg] = useState<{ text: string; tone: AlertTone } | null>(null);
  const [lastToken, setLastToken] = useState<string | null>(null);
  const [deviceAdminOptIn, setDeviceAdminOptIn] = useState(false);

  const gidValid = isValidId(gid.trim());
  const studentValid = isValidId(studentId.trim());

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedGid(gid.trim()), 400);
    return () => window.clearTimeout(t);
  }, [gid]);

  // Carga inicial de clave separada por rol (debounced y con cancelación para evitar carreras/claves basura al tipear)
  useEffect(() => {
    if (!isValidId(debouncedGid)) {
      setKeyInfo(null);
      setLoadingKey(false);
      return;
    }
    let cancelled = false;
    setLoadingKey(true);
    getOrCreateRoleKey('guardian', debouncedGid)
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
  }, [debouncedGid]);

  const loadStudents = useCallback(async () => {
    const res = await api<{ ok: boolean; students?: StudentItem[] }>(`/schools/${schoolId}/students`);
    if (res.data.ok && res.data.students) {
      setStudents(res.data.students);
      if (res.data.students.length > 0) {
        setStudentId((prev) =>
          prev && res.data.students!.some((s) => s.studentId === prev) ? prev : res.data.students![0].studentId,
        );
      } else {
        setStudentId('');
      }
    }
  }, [schoolId]);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  const loadRoster = useCallback(async () => {
    const sid = studentId.trim();
    if (!isValidId(sid)) {
      setRosterEntries([]);
      setRosterVersion(null);
      return;
    }
    setLoadingRoster(true);
    const res = await api<{ ok: boolean; token?: string }>(`/schools/${schoolId}/students/${sid}/roster`);
    if (res.data.ok && res.data.token) {
      const decoded = decodeJws<GuardianRosterPayload>(res.data.token);
      if (decoded) {
        setRosterEntries([...decoded.payload.guardians]);
        setRosterVersion(decoded.payload.version);
        setLoadingRoster(false);
        return;
      }
    }
    setRosterEntries([]);
    setRosterVersion(null);
    setLoadingRoster(false);
  }, [schoolId, studentId]);

  useEffect(() => {
    const t = window.setTimeout(loadRoster, 300);
    return () => window.clearTimeout(t);
  }, [loadRoster]);

  // Sincroniza secuencia, último estado y preferencia opcional de Device Admin al cambiar de identidad
  useEffect(() => {
    const sid = studentId.trim();
    const cleanGid = gid.trim();
    if (!sid) {
      setDeviceAdminOptIn(false);
    } else {
      setDeviceAdminOptIn(readDeviceAdminOptIn(schoolId, sid));
    }
    if (!sid || !cleanGid) {
      setSeq(0);
      setLastDecision(null);
      return;
    }
    setSeq(readStoredSeq(schoolId, sid, cleanGid));
    const saved = localStorage.getItem(stateStorageKey(schoolId, sid, cleanGid));
    setLastDecision(saved === 'granted' || saved === 'revoked' ? saved : null);
    setConfirmRevoke(false);
  }, [schoolId, studentId, gid]);

  function handleToggleDeviceAdmin() {
    const sid = studentId.trim();
    if (!isValidId(sid)) return;
    const next = !deviceAdminOptIn;
    setDeviceAdminOptIn(next);
    localStorage.setItem(deviceAdminStorageKey(schoolId, sid), next ? '1' : '0');
  }

  const cleanGid = gid.trim();
  const cleanSid = studentId.trim();
  const keyReady = Boolean(keyInfo && debouncedGid === cleanGid);
  const existingEntry = rosterEntries.find((g) => g.gid === cleanGid);
  const keyMatchesRoster = existingEntry && keyReady ? sameEcPublicJwk(existingEntry.jwk, keyInfo!.publicJwk) : false;
  const isRegisteredActive = Boolean(existingEntry && keyMatchesRoster && existingEntry.status === 'active');
  const isRegisteredSuspended = Boolean(existingEntry && keyMatchesRoster && existingEntry.status === 'suspended');
  const keyMismatch = Boolean(existingEntry && keyReady && !keyMatchesRoster);

  const customRangeInvalid = preset === 'custom' && (customEndHour <= customStartHour || customEndHour - customStartHour > 10);
  const preview = customRangeInvalid ? null : buildWindows(preset, customStartHour, customEndHour);

  async function handleCreateDemoStudent() {
    setBusy('demo');
    setMsg(null);
    try {
      const sid = await demoStudentId(schoolId);
      await loadStudents();
      setStudentId(sid);
      setManualStudentMode(false);
      setMsg({ text: `Alumno de demo disponible (${aliasOf(schoolId, sid) ?? sid}).`, tone: 'success' });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'No se pudo obtener el alumno de demo.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function handleRegisterTutor(status: 'active' | 'suspended' = 'active') {
    if (!keyInfo || !gidValid || !studentValid) return;
    setMsg(null);
    setBusy(status === 'suspended' ? 'suspend' : 'register');
    try {
      const res = await adminApi<{ ok: boolean; error?: string }>(
        `/schools/${schoolId}/students/${cleanSid}/guardians`,
        { schoolId, body: { gid: cleanGid, publicJwk: keyInfo.publicJwk, status } },
      );
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          res.data.error ??
            'Requiere acceso de administración. Ingresá el token maestro o iniciá sesión en "Paso 1 · Escuela → Acceso de administración".',
        );
      }
      if (!res.data.ok) throw new Error(res.data.error ?? 'No se pudo actualizar el padrón de tutores.');
      await loadRoster();
      setMsg({
        text:
          status === 'active'
            ? `Clave del tutor "${cleanGid}" registrada y activa en el padrón escolar.`
            : `Tutor "${cleanGid}" marcado como suspendido en el padrón escolar.`,
        tone: status === 'active' ? 'success' : 'warning',
      });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al registrar la clave.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function relay(path: string, token: string) {
    return operatorApi<{ ok: boolean; error?: string }>(
      path,
      {
        role: 'guardian',
        schoolId,
        scopeId: cleanSid,
        subjectId: cleanGid,
        privateKey: keyInfo!.keyPair.privateKey,
        kid: keyInfo!.kid,
      },
      { body: { token } },
    );
  }

  async function handleSignGrant() {
    if (!keyInfo || !isRegisteredActive || customRangeInvalid) return;
    setMsg(null);
    setConfirmRevoke(false);
    setBusy('grant');
    try {
      const now = Date.now();
      const nextSeq = Math.max(seq, readStoredSeq(schoolId, cleanSid, cleanGid)) + 1;
      const built = buildWindows(preset, customStartHour, customEndHour);
      const payload = {
        v: 1,
        gid: cleanGid,
        schoolId,
        studentId: cleanSid,
        seq: nextSeq,
        iat: now,
        validFrom: built.validFrom,
        validUntil: built.validUntil,
        windows: built.windows,
      };
      const token = await signJwsInBrowser('af-grant+jws', keyInfo.kid, payload, keyInfo.keyPair.privateKey);
      setLastToken(token);

      const { data } = await relay('/grants', token);
      if (!data.ok) throw new Error(data.error ?? 'El servidor rechazó la autorización.');
      saveStoredSeq(schoolId, cleanSid, cleanGid, nextSeq);
      localStorage.setItem(stateStorageKey(schoolId, cleanSid, cleanGid), 'granted');
      setSeq(nextSeq);
      setLastDecision('granted');
      setMsg({
        text: `Autorización firmada y enviada (secuencia ${nextSeq}). Horario: ${built.summary}.${
          built.coversNow ? ' Activa en este momento.' : ' Ahora mismo estás fuera de la franja autorizada.'
        }`,
        tone: 'success',
      });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al firmar la autorización.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function handleSignRevocation() {
    if (!keyInfo || !isRegisteredActive) return;
    setMsg(null);
    setConfirmRevoke(false);
    setBusy('revoke');
    try {
      const now = Date.now();
      const nextSeq = Math.max(seq, readStoredSeq(schoolId, cleanSid, cleanGid)) + 1;
      const payload = {
        v: 1,
        gid: cleanGid,
        schoolId,
        studentId: cleanSid,
        seq: nextSeq,
        iat: now,
      };
      const token = await signJwsInBrowser('af-revoke+jws', keyInfo.kid, payload, keyInfo.keyPair.privateKey);
      setLastToken(token);

      const { data } = await relay('/revocations', token);
      if (!data.ok) throw new Error(data.error ?? 'El servidor rechazó la revocación.');
      saveStoredSeq(schoolId, cleanSid, cleanGid, nextSeq);
      localStorage.setItem(stateStorageKey(schoolId, cleanSid, cleanGid), 'revoked');
      setSeq(nextSeq);
      setLastDecision('revoked');
      setMsg({
        text: `Revocación / oposición expresa firmada y enviada (secuencia ${nextSeq}). Mientras esté vigente, ningún docente podrá bloquear este teléfono.`,
        tone: 'warning',
      });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al firmar la revocación.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  const studentLabel = (sid: string) => aliasOf(schoolId, sid) ?? sid;

  const steps: StepItem[] = [
    {
      label: 'Identidad y alumno',
      detail: studentValid ? studentLabel(cleanSid) : 'Elegí un alumno',
      status: studentValid && gidValid ? 'done' : 'active',
    },
    {
      label: 'Registrar clave en padrón',
      detail: isRegisteredActive ? 'Clave activa en escuela' : keyMismatch ? 'Hay otra clave registrada' : 'Vincular JWK pública',
      status: isRegisteredActive ? 'done' : studentValid && gidValid ? 'active' : 'pending',
    },
    {
      label: 'Firmar consentimiento',
      detail:
        lastDecision === 'granted'
          ? `Autorizado (seq ${seq})`
          : lastDecision === 'revoked'
            ? `Revocado (seq ${seq})`
            : 'Autorizar horario o revocar',
      status: lastDecision ? 'done' : isRegisteredActive ? 'active' : 'pending',
    },
  ];

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Cabecera */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-emerald-700 text-white flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-navy-900 tracking-tight">
                  Panel del Tutor — Llave 1
                </h2>
                <Badge tone="success">Consentimiento primero</Badge>
                {lastDecision === 'granted' && <Badge tone="success" dot>Autorización seq {seq}</Badge>}
                {lastDecision === 'revoked' && <Badge tone="purple" dot>Revocado seq {seq}</Badge>}
              </div>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                El docente solo puede pausar el teléfono si existe una autorización vigente firmada con tu clave privada P-256.
                La revocación prevalece siempre.
              </p>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs flex flex-col gap-1 shrink-0">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold text-slate-700">Clave local (ES256):</span>
              {keyInfo ? (
                <CopyButton text={keyInfo.kid} label="Copiar kid" size="xs" />
              ) : null}
            </div>
            <span className="font-mono text-[11px] text-navy-900 break-all">
              {loadingKey ? 'Generando clave…' : keyInfo ? `${keyInfo.kid.slice(0, 22)}…` : 'ID inválido'}
            </span>
          </div>
        </div>
      </Card>

      <Stepper steps={steps} ariaLabel="Pasos del tutor" />

      {msg && (
        <Alert tone={msg.tone} onDismiss={() => setMsg(null)}>
          {msg.text}
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Identidad y padrón */}
        <Card className="p-5 sm:p-6 space-y-4">
          <CardHeader
            icon={<UserCheck className="w-5 h-5" />}
            title="1. Identidad y vinculación"
            subtitle="Tu clave privada se queda en este navegador. Solo se envía la clave pública y el ID opaco."
            iconBg="bg-emerald-50 text-emerald-700"
            action={
              <Button size="sm" variant="ghost" icon={<RefreshCw className={`w-3.5 h-3.5 ${loadingRoster ? 'animate-spin' : ''}`} />} onClick={() => { loadStudents(); loadRoster(); }}>
                Refrescar
              </Button>
            }
          />

          <div>
            <Label htmlFor="tutor-gid" required>ID opaco del tutor (gid)</Label>
            <Input
              id="tutor-gid"
              type="text"
              value={gid}
              onChange={(e) => setGid(e.target.value)}
              hasError={gid.trim().length > 0 && !gidValid}
              placeholder="tutor-mama"
            />
            <FieldHint error={gid.trim().length > 0 && !gidValid}>
              No uses tu nombre real ni DNI. Solo letras, números, - o _.
            </FieldHint>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor={manualStudentMode ? 'tutor-student-input' : 'tutor-student-select'} className="text-xs font-semibold text-slate-700">
                Alumno (seudónimo) <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => setManualStudentMode((v) => !v)}
                className="text-xs font-semibold text-navy-700 hover:underline"
              >
                {manualStudentMode ? 'Elegir de la lista' : 'Ingresar ID manual'}
              </button>
            </div>

            {manualStudentMode ? (
              <Input
                id="tutor-student-input"
                type="text"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                hasError={studentId.trim().length > 0 && !studentValid}
                placeholder="sY3M_dmjdvIcfcDkr2cbSlg"
                className="font-mono text-xs"
              />
            ) : students.length > 0 ? (
              <Select
                id="tutor-student-select"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
              >
                {students.map((s) => (
                  <option key={s.studentId} value={s.studentId}>
                    {aliasOf(schoolId, s.studentId) ?? 'Sin alias local'} — {s.studentId}
                  </option>
                ))}
              </Select>
            ) : (
              <div className="p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>No hay alumnos todavía en {schoolId}.</span>
                <Button size="sm" variant="secondary" loading={busy === 'demo'} onClick={handleCreateDemoStudent}>
                  Crear alumno demo
                </Button>
              </div>
            )}
          </div>

          {/* Estado actual en el padrón */}
          {studentValid && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">
                  Estado en padrón {rosterVersion ? `(v${rosterVersion})` : ''}
                </span>
                {isRegisteredActive ? (
                  <Badge tone="success" dot>Registrado y activo</Badge>
                ) : isRegisteredSuspended ? (
                  <Badge tone="warning" dot>Suspendido</Badge>
                ) : keyMismatch ? (
                  <Badge tone="danger" dot>Clave distinta registrada</Badge>
                ) : (
                  <Badge tone="neutral" dot>No registrado</Badge>
                )}
              </div>

              {keyMismatch && (
                <p className="text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2">
                  El ID <strong>{cleanGid}</strong> tiene otra clave pública en el padrón. Volvé a registrarla si querés usar la clave de este navegador.
                </p>
              )}

              {rosterEntries.length > 0 && (
                <div className="pt-1 border-t border-slate-200">
                  <p className="text-[11px] text-slate-500 mb-1">Tutores de este alumno:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {rosterEntries.map((g) => (
                      <span
                        key={g.gid}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[11px] text-slate-700"
                      >
                        {g.gid}
                        <span className={g.status === 'active' ? 'text-emerald-700' : 'text-amber-700'}>
                          ({g.status === 'active' ? 'activo' : 'susp.'})
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="navy"
              className="flex-1"
              loading={busy === 'register'}
              disabled={!keyReady || !gidValid || !studentValid}
              onClick={() => handleRegisterTutor('active')}
              icon={<KeyRound className="w-4 h-4" />}
            >
              {isRegisteredActive
                ? 'Re-registrar clave activa'
                : isRegisteredSuspended
                  ? 'Reactivar mi clave'
                  : 'Registrar mi clave en el padrón'}
            </Button>

            {isRegisteredActive && (
              <Button
                variant="outline"
                loading={busy === 'suspend'}
                onClick={() => handleRegisterTutor('suspended')}
                icon={<PauseCircle className="w-4 h-4" />}
              >
                Suspender
              </Button>
            )}
          </div>
        </Card>

        {/* Declaración de consentimiento */}
        <Card className="p-5 sm:p-6 space-y-4">
          <CardHeader
            icon={<Clock className="w-5 h-5" />}
            title="2. Declaración de consentimiento"
            subtitle="Elegí la ventana horaria y firmá la autorización o tu oposición expresa."
            iconBg="bg-foco-50 text-foco-700"
            action={<Badge tone="navy" className="tabular-nums">Próxima seq: {seq + 1}</Badge>}
          />

          <div className="space-y-2.5" role="radiogroup" aria-label="Franja horaria autorizada">
            <label
              className={`flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                preset === 'school' ? 'border-navy-600 bg-navy-50/70' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="window-preset"
                checked={preset === 'school'}
                onChange={() => setPreset('school')}
                className="mt-0.5 accent-navy-900"
              />
              <div className="text-xs">
                <p className="font-bold text-navy-900">Horario escolar estándar (Lun–Vie, 08:00–13:00)</p>
                <p className="text-slate-600 mt-0.5">Fuera de ese horario, el teléfono se desbloquea automáticamente.</p>
              </div>
            </label>

            <label
              className={`flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                preset === 'now' ? 'border-foco-500 bg-foco-50/80' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="window-preset"
                checked={preset === 'now'}
                onChange={() => setPreset('now')}
                className="mt-0.5 accent-foco-600"
              />
              <div className="text-xs">
                <p className="font-bold text-navy-900">Ventana de prueba ahora (+2 h)</p>
                <p className="text-slate-600 mt-0.5">Útil para probar el flujo completo de bloqueo si estás fuera del horario escolar o en fin de semana.</p>
              </div>
            </label>

            <label
              className={`flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer ${
                preset === 'custom' ? 'border-navy-600 bg-navy-50/70' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="window-preset"
                checked={preset === 'custom'}
                onChange={() => setPreset('custom')}
                className="mt-0.5 accent-navy-900"
              />
              <div className="text-xs flex-1 space-y-2">
                <p className="font-bold text-navy-900">Franja personalizada (Lun–Vie)</p>
                {preset === 'custom' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label className="flex items-center gap-1.5 text-slate-700">
                      Desde
                      <Select
                        value={customStartHour}
                        onChange={(e) => setCustomStartHour(Number(e.target.value))}
                        className="w-24 py-1.5 min-h-8 text-xs"
                      >
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                        ))}
                      </Select>
                    </label>
                    <label className="flex items-center gap-1.5 text-slate-700">
                      Hasta
                      <Select
                        value={customEndHour}
                        onChange={(e) => setCustomEndHour(Number(e.target.value))}
                        className="w-24 py-1.5 min-h-8 text-xs"
                      >
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                        ))}
                      </Select>
                    </label>
                  </div>
                )}
              </div>
            </label>
          </div>

          {customRangeInvalid && (
            <Alert tone="error">
              La hora de fin debe ser mayor a la de inicio y la ventana diaria no puede superar las 10 horas (límite del núcleo).
            </Alert>
          )}

          {preview && (
            <div className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
              preview.coversNow
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}>
              <PlayCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">{preview.summary}</p>
                <p className="mt-0.5">
                  {preview.coversNow
                    ? 'El horario actual está dentro de la ventana: una orden docente podrá bloquear el teléfono ahora.'
                    : 'El horario actual está fuera de esta ventana: el simulador mostrará OUTSIDE_AUTHORIZED_WINDOW aunque el docente ordene bloquear.'}
                </p>
              </div>
            </div>
          )}

          {!isRegisteredActive && (
            <Alert tone="info">
              Primero registrá tu clave activa en el padrón escolar (panel izquierdo) para poder firmar y transmitir.
            </Alert>
          )}

          <div className="space-y-2.5 pt-1">
            <Button
              variant="success"
              size="lg"
              fullWidth
              loading={busy === 'grant'}
              disabled={!keyInfo || !isRegisteredActive || customRangeInvalid}
              onClick={handleSignGrant}
              icon={<ShieldCheck className="w-5 h-5" />}
            >
              Firmar autorización (af-grant)
            </Button>

            {confirmRevoke ? (
              <div className="p-3.5 rounded-xl border border-purple-200 bg-purple-50 space-y-2.5 text-xs text-purple-950 animate-panel-in">
                <p className="font-semibold">
                  ¿Confirmás emitir una oposición expresa? Prevalecerá sobre cualquier autorización y el teléfono no podrá bloquearse hasta que firmes una nueva autorización con mayor secuencia.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="purple"
                    size="sm"
                    loading={busy === 'revoke'}
                    onClick={handleSignRevocation}
                    icon={<ShieldAlert className="w-4 h-4" />}
                  >
                    Sí, revocar ahora
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmRevoke(false)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="purple"
                size="md"
                fullWidth
                disabled={!keyInfo || !isRegisteredActive}
                onClick={() => setConfirmRevoke(true)}
                icon={<ShieldAlert className="w-4 h-4" />}
              >
                Revocar / Oponerme (af-revoke)
              </Button>
            )}
          </div>

          {onNavigate && lastDecision === 'granted' && (
            <button
              type="button"
              onClick={() => onNavigate('teacher')}
              className="w-full pt-2 border-t border-slate-100 flex items-center justify-center gap-1.5 text-xs font-bold text-navy-800 hover:text-navy-600"
            >
              <span>Siguiente paso: ir al Panel del Docente</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </Card>
      </div>

      {/* Protección adicional opcional (Device Admin en Android) */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                deviceAdminOptIn ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
              }`}
              aria-hidden="true"
            >
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-navy-900">
                  Protección adicional contra desinstalación (Android)
                </h3>
                <Badge tone={deviceAdminOptIn ? 'success' : 'neutral'} dot>
                  {deviceAdminOptIn ? 'Opcional · Activada' : 'Opcional · Desactivada'}
                </Badge>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                Preferencia <strong>voluntaria</strong> y <strong>sin perfil MDM</strong> (no instala administrador de dispositivo de empresa ni Device Owner).
                Si la familia decide habilitarla en el teléfono del alumno y luego el alumno la desactiva, la app envía una alerta visible al docente con el código{' '}
                <code className="font-mono font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 text-[11px]">
                  PROTECTION_DISABLED
                </code>
                .
              </p>
              <p className="text-[11px] text-slate-500">
                Esta elección se guarda localmente en este navegador para{' '}
                {studentValid ? (
                  <>
                    <strong className="text-slate-700">{studentLabel(cleanSid)}</strong> ({schoolId}).
                  </>
                ) : (
                  'el alumno seleccionado.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 self-start sm:self-center">
            <span className="text-xs font-semibold text-slate-700" id="tutor-device-admin-label">
              {deviceAdminOptIn ? 'Solicitada' : 'No solicitada'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={deviceAdminOptIn}
              aria-labelledby="tutor-device-admin-label"
              aria-describedby="tutor-device-admin-desc"
              disabled={!studentValid}
              onClick={handleToggleDeviceAdmin}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-700 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${
                deviceAdminOptIn ? 'bg-emerald-700' : 'bg-slate-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  deviceAdminOptIn ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
        <p id="tutor-device-admin-desc" className="sr-only">
          Activar o desactivar la preferencia voluntaria de protección adicional contra desinstalación en Android.
        </p>
      </Card>

      {lastToken && <TokenInspector token={lastToken} title="Última declaración firmada del tutor" />}
    </div>
  );
}
