import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  KeyRound,
  Lock,
  LogOut,
  Pencil,
  Plus,
  Printer,
  QrCode as QrIcon,
  RefreshCw,
  School,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
  Check,
} from 'lucide-react';
import {
  adminApi,
  api,
  clearAdminSession,
  DEMO_ALIAS,
  DEMO_INTERNAL_ID,
  getActiveAdminMode,
  getSchoolAudit,
  isValidId,
  listSchoolAdmins,
  operatorSession,
  registerSchoolAdmin,
  saveAdminIdentity,
  setAdminMasterToken,
  type AdminAuthMode,
  type AuditChain,
  type AuditEntry,
  type ClassroomItem,
  type SchoolAdminItem,
  type SchoolInfo,
  type StudentItem,
} from '../api.ts';
import { getOrCreateRoleKey, type StoredKeyInfo } from '../crypto.ts';
import { aliasOf, exportAliases, importAliases, setAlias } from '../aliases.ts';
import { decodeJws, type ClassroomRosterPayload } from '../jws.ts';
import { formatDateTimeShort } from '../status.ts';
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
  Stepper,
  type AlertTone,
  type StepItem,
} from '../components/ui.tsx';

interface ClassroomDetails extends ClassroomItem {
  teacherCount: number;
  studentIds: readonly string[];
}

interface QrState {
  readonly dataUrl: string;
  readonly payloadJson: string;
  readonly studentId: string;
  readonly expiresAt: number;
}

export function SchoolAdmin({
  schoolId,
  onSchoolCreated,
  onNavigate,
}: {
  schoolId: string;
  onSchoolCreated?: (newSchoolId: string) => void;
  onNavigate?: (tab: 'admin' | 'tutor' | 'teacher' | 'simulator') => void;
}) {
  const [schoolData, setSchoolData] = useState<SchoolInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [internalId, setInternalId] = useState(DEMO_INTERNAL_ID);
  const [displayName, setDisplayName] = useState(DEMO_ALIAS);
  const [enrolling, setEnrolling] = useState(false);

  const [students, setStudents] = useState<StudentItem[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<string | null>(null);
  const [editingAliasFor, setEditingAliasFor] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [confirmReQrFor, setConfirmReQrFor] = useState<string | null>(null);
  const [aliasVersion, setAliasVersion] = useState(0);

  const [qr, setQr] = useState<QrState | null>(null);
  const [qrRemaining, setQrRemaining] = useState('');

  const [classroomId, setClassroomId] = useState('aula-102');
  const [classroomName, setClassroomName] = useState('5to Grado B');
  const [creatingClass, setCreatingClass] = useState(false);
  const [classrooms, setClassrooms] = useState<ClassroomDetails[]>([]);
  const [addingToClass, setAddingToClass] = useState<string | null>(null);

  const [showNewSchool, setShowNewSchool] = useState(false);
  const [newSchoolId, setNewSchoolId] = useState('');
  const [newSchoolName, setNewSchoolName] = useState('');
  const [creatingSchool, setCreatingSchool] = useState(false);

  // Acceso de administración (token maestro en sessionStorage o clave local ES256)
  const [adminMode, setAdminMode] = useState<AdminAuthMode>(() => getActiveAdminMode(schoolId));
  const [authPanelOpen, setAuthPanelOpen] = useState(false);
  const [authHighlight, setAuthHighlight] = useState(false);
  const [masterTokenDraft, setMasterTokenDraft] = useState('');
  const [adminIdDraft, setAdminIdDraft] = useState('admin-escuela');
  const [debouncedAdminId, setDebouncedAdminId] = useState('admin-escuela');
  const [adminKeyInfo, setAdminKeyInfo] = useState<StoredKeyInfo | null>(null);
  const [loadingAdminKey, setLoadingAdminKey] = useState(false);
  const [authBusy, setAuthBusy] = useState<null | 'register' | 'login'>(null);
  const [authFeedback, setAuthFeedback] = useState<{ text: string; tone: AlertTone } | null>(null);
  const [registeredAdmins, setRegisteredAdmins] = useState<SchoolAdminItem[]>([]);
  const [adminsAuthRequired, setAdminsAuthRequired] = useState(false);

  // Auditoría encadenada
  const [auditChain, setAuditChain] = useState<AuditChain | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditAuthRequired, setAuditAuthRequired] = useState(false);

  const [msg, setMsg] = useState<{ text: string; tone: AlertTone } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const refreshAdminMode = useCallback(() => {
    setAdminMode(getActiveAdminMode(schoolId));
  }, [schoolId]);

  const handleAuthRejection = useCallback(
    (status: number, errorText?: string, silent = false) => {
      if (status === 401 || status === 403) {
        setAuthPanelOpen(true);
        setAuthHighlight(true);
        refreshAdminMode();
        if (!silent) {
          setAuthFeedback({
            text:
              errorText ??
              'Esta operación requiere acceso de administración. Ingresá el token maestro o iniciá sesión con tu clave escolar.',
            tone: 'warning',
          });
        }
        return true;
      }
      return false;
    },
    [refreshAdminMode],
  );

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    const res = await getSchoolAudit(schoolId, 30);
    if (res.status === 401 || res.status === 403) {
      setAuditAuthRequired(true);
      setAuditChain(null);
      setAuditEntries([]);
      setAuditError(res.data.error ?? 'Requiere acceso de administración para consultar la auditoría.');
      handleAuthRejection(res.status, res.data.error, true);
      setAuditLoading(false);
      return;
    }
    setAuditAuthRequired(false);
    if (res.data.ok && res.data.chain && res.data.entries) {
      setAuditChain(res.data.chain);
      setAuditEntries(res.data.entries);
    } else {
      setAuditChain(null);
      setAuditEntries([]);
      setAuditError(res.data.error ?? 'No se pudo cargar la auditoría encadenada.');
    }
    setAuditLoading(false);
  }, [schoolId, handleAuthRejection]);

  const loadAdmins = useCallback(async () => {
    const res = await listSchoolAdmins(schoolId);
    if (res.status === 401 || res.status === 403) {
      setAdminsAuthRequired(true);
      setRegisteredAdmins([]);
      handleAuthRejection(res.status, res.data.error, true);
      return;
    }
    setAdminsAuthRequired(false);
    if (res.data.ok && res.data.admins) {
      setRegisteredAdmins(res.data.admins);
    } else {
      setRegisteredAdmins([]);
    }
  }, [schoolId, handleAuthRejection]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [schoolRes, studentsRes, classroomsRes] = await Promise.all([
      api<{ ok: boolean; school?: SchoolInfo; error?: string }>(`/schools/${schoolId}`),
      api<{ ok: boolean; students?: StudentItem[]; error?: string }>(`/schools/${schoolId}/students`),
      api<{ ok: boolean; classrooms?: ClassroomItem[]; error?: string }>(`/schools/${schoolId}/classrooms`),
    ]);

    if (!schoolRes.data.ok || !schoolRes.data.school) {
      setSchoolData(null);
      setLoadError(schoolRes.data.error ?? 'No se pudo cargar la información de la escuela.');
      setLoading(false);
      return;
    }

    setSchoolData(schoolRes.data.school);
    const loadedStudents = studentsRes.data.ok && studentsRes.data.students ? studentsRes.data.students : [];
    setStudents(loadedStudents);
    setSelectedStudent((prev) =>
      prev && loadedStudents.some((s) => s.studentId === prev)
        ? prev
        : loadedStudents[0]?.studentId ?? null,
    );

    if (classroomsRes.data.ok && classroomsRes.data.classrooms) {
      const enriched = await Promise.all(
        classroomsRes.data.classrooms.map(async (c) => {
          const rosterRes = await api<{ ok: boolean; token?: string }>(
            `/schools/${schoolId}/classrooms/${c.classroom_id}/roster`,
          );
          const decoded = rosterRes.data.ok && rosterRes.data.token
            ? decodeJws<ClassroomRosterPayload>(rosterRes.data.token)
            : null;
          return {
            ...c,
            teacherCount: decoded?.payload.teachers.length ?? 0,
            studentIds: decoded?.payload.students ?? [],
          };
        }),
      );
      setClassrooms(enriched);
    } else {
      setClassrooms([]);
    }

    setLoading(false);
    refreshAdminMode();
    void loadAdmins();
    void loadAudit();
  }, [schoolId, refreshAdminMode, loadAdmins, loadAudit]);

  useEffect(() => {
    setQr(null);
    setConfirmReQrFor(null);
    setEditingAliasFor(null);
    setMsg(null);
    setAuthFeedback(null);
    setAuthHighlight(false);
    setAuthPanelOpen(false);
    setAdminMode(getActiveAdminMode(schoolId));
    loadAll();
  }, [schoolId, loadAll]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedAdminId(adminIdDraft.trim()), 350);
    return () => window.clearTimeout(t);
  }, [adminIdDraft]);

  useEffect(() => {
    if (!authPanelOpen || !isValidId(debouncedAdminId)) {
      if (!isValidId(debouncedAdminId)) setAdminKeyInfo(null);
      setLoadingAdminKey(false);
      return;
    }
    let cancelled = false;
    setLoadingAdminKey(true);
    getOrCreateRoleKey('admin', debouncedAdminId)
      .then((info) => {
        if (!cancelled) {
          setAdminKeyInfo(info);
          setLoadingAdminKey(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error(err);
          setAdminKeyInfo(null);
          setLoadingAdminKey(false);
          setAuthFeedback({ text: 'No se pudo generar la clave ES256 de administración.', tone: 'error' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authPanelOpen, debouncedAdminId]);

  // Cuenta regresiva de validez del QR presencial (15 min)
  useEffect(() => {
    if (!qr) {
      setQrRemaining('');
      return;
    }
    const tick = () => {
      const diff = qr.expiresAt - Date.now();
      if (diff <= 0) {
        setQrRemaining('Vencido');
        return;
      }
      const m = Math.floor(diff / 60_000);
      const s = Math.floor((diff % 60_000) / 1000);
      setQrRemaining(`${m}m ${String(s).padStart(2, '0')}s`);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [qr]);

  const label = (studentId: string) => aliasOf(schoolId, studentId) ?? 'Sin nombre local';
  void aliasVersion;

  async function issueQr(studentId: string) {
    const res = await adminApi<{ ok: boolean; qrData?: string; expiresAt?: number; error?: string }>(
      `/schools/${schoolId}/students/${studentId}/enrollment-tickets`,
      { schoolId, body: {} },
    );
    if (!res.data.ok || !res.data.qrData || !res.data.expiresAt) {
      handleAuthRejection(res.status, res.data.error);
      throw new Error(res.data.error ?? 'No se pudo emitir el ticket de enrolamiento.');
    }
    // El formato normativo del QR es { v, schoolId, studentId, ticket, url }.
    const payloadJson = JSON.stringify({ ...JSON.parse(res.data.qrData), url: window.location.origin });
    const dataUrl = await QRCode.toDataURL(payloadJson, {
      width: 300,
      margin: 2,
      color: { dark: '#042052', light: '#ffffff' },
    });
    setQr({ dataUrl, payloadJson, studentId, expiresAt: res.data.expiresAt });
  }

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    const cleanInternal = internalId.trim();
    if (!cleanInternal) {
      setMsg({ text: 'Ingresá un ID interno (por ejemplo, legajo o número de lista).', tone: 'error' });
      return;
    }
    setMsg(null);
    setEnrolling(true);
    try {
      const res = await adminApi<{ ok: boolean; studentId?: string; deviceEnrolled?: boolean; error?: string }>(
        `/schools/${schoolId}/students`,
        { schoolId, body: { internalId: cleanInternal } },
      );
      if (!res.data.ok || !res.data.studentId) {
        handleAuthRejection(res.status, res.data.error);
        throw new Error(res.data.error ?? 'No se pudo dar de alta al alumno.');
      }
      if (displayName.trim()) {
        setAlias(schoolId, res.data.studentId, displayName.trim());
        setAliasVersion((v) => v + 1);
      }
      setSelectedStudent(res.data.studentId);
      await issueQr(res.data.studentId);
      await loadAll();
      setMsg({
        text: `Alta completada para ${displayName.trim() || cleanInternal}. Seudónimo: ${res.data.studentId}. QR presencial listo.`,
        tone: 'success',
      });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al dar de alta al alumno.', tone: 'error' });
    } finally {
      setEnrolling(false);
    }
  }

  async function handleQuickDemoStudent() {
    setInternalId(DEMO_INTERNAL_ID);
    setDisplayName(DEMO_ALIAS);
    setMsg(null);
    setEnrolling(true);
    try {
      const res = await adminApi<{ ok: boolean; studentId?: string; error?: string }>(
        `/schools/${schoolId}/students`,
        { schoolId, body: { internalId: DEMO_INTERNAL_ID } },
      );
      if (!res.data.ok || !res.data.studentId) {
        handleAuthRejection(res.status, res.data.error);
        throw new Error(res.data.error ?? 'No se pudo crear el alumno de demo.');
      }
      setAlias(schoolId, res.data.studentId, DEMO_ALIAS);
      setAliasVersion((v) => v + 1);
      setSelectedStudent(res.data.studentId);
      await issueQr(res.data.studentId);
      await loadAll();
      setMsg({ text: `Alumno de demo creado (${DEMO_ALIAS}) con QR listo.`, tone: 'success' });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error creando alumno de demo.', tone: 'error' });
    } finally {
      setEnrolling(false);
    }
  }

  async function handleNewQr(studentId: string) {
    setMsg(null);
    setConfirmReQrFor(null);
    try {
      setSelectedStudent(studentId);
      await issueQr(studentId);
      setMsg({
        text: `QR nuevo generado para ${label(studentId)}. Cuando el alumno lo escanee, cualquier teléfono anterior queda revocado.`,
        tone: 'success',
      });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'No se pudo generar el QR.', tone: 'error' });
    }
  }

  function handleSaveAlias(studentId: string) {
    setAlias(schoolId, studentId, aliasDraft);
    setAliasVersion((v) => v + 1);
    setEditingAliasFor(null);
    setMsg({ text: 'Alias local actualizado en este navegador (no se envió al servidor).', tone: 'success' });
  }

  async function handleCreateClassroom(e: React.FormEvent) {
    e.preventDefault();
    const cid = classroomId.trim();
    const name = classroomName.trim();
    if (!isValidId(cid)) {
      setMsg({
        text: 'El ID del aula debe empezar con letra o número y contener solo letras, números, guiones o guiones bajos (máx. 64).',
        tone: 'error',
      });
      return;
    }
    if (!name) {
      setMsg({ text: 'Ingresá un nombre institucional para el aula.', tone: 'error' });
      return;
    }
    setMsg(null);
    setCreatingClass(true);
    try {
      const res = await adminApi<{ ok: boolean; error?: string }>(`/schools/${schoolId}/classrooms`, {
        schoolId,
        body: { classroomId: cid, name },
      });
      if (!res.data.ok) {
        handleAuthRejection(res.status, res.data.error);
        throw new Error(res.data.error ?? 'No se pudo crear el aula.');
      }
      setMsg({ text: `Aula "${name}" (${cid}) creada correctamente.`, tone: 'success' });
      setClassroomId('');
      setClassroomName('');
      await loadAll();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al crear el aula.', tone: 'error' });
    } finally {
      setCreatingClass(false);
    }
  }

  async function handleCreateSchool(e: React.FormEvent) {
    e.preventDefault();
    const sid = newSchoolId.trim();
    const sname = newSchoolName.trim();
    if (!isValidId(sid)) {
      setMsg({
        text: 'El ID de la escuela debe cumplir ^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$.',
        tone: 'error',
      });
      return;
    }
    setCreatingSchool(true);
    setMsg(null);
    try {
      // POST /api/schools acepta token maestro (sin alcance de escuela previa)
      const res = await adminApi<{ ok: boolean; school?: { id: string; name: string }; error?: string }>('/schools', {
        body: { id: sid, name: sname || sid },
      });
      if (!res.data.ok || !res.data.school) {
        handleAuthRejection(res.status, res.data.error);
        throw new Error(res.data.error ?? 'No se pudo crear la escuela.');
      }
      setShowNewSchool(false);
      setNewSchoolId('');
      setNewSchoolName('');
      onSchoolCreated?.(res.data.school.id);
      setMsg({ text: `Escuela "${res.data.school.name}" lista.`, tone: 'success' });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al crear la escuela.', tone: 'error' });
    } finally {
      setCreatingSchool(false);
    }
  }

  async function handleAddStudentToClass(cId: string, sId: string) {
    setMsg(null);
    setAddingToClass(cId);
    try {
      const res = await adminApi<{ ok: boolean; error?: string }>(
        `/schools/${schoolId}/classrooms/${cId}/students`,
        { schoolId, body: { studentId: sId } },
      );
      if (!res.data.ok) {
        handleAuthRejection(res.status, res.data.error);
        throw new Error(res.data.error ?? 'No se pudo asignar el alumno.');
      }
      setMsg({ text: `${label(sId)} agregado al aula ${cId}. Padrón actualizado y firmado.`, tone: 'success' });
      await loadAll();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al agregar al aula.', tone: 'error' });
    } finally {
      setAddingToClass(null);
    }
  }

  function handleSaveMasterToken(e: React.FormEvent) {
    e.preventDefault();
    const clean = masterTokenDraft.trim();
    if (!clean) {
      setAuthFeedback({ text: 'Ingresá el token maestro (AF_ADMIN_TOKEN) para activarlo en esta pestaña.', tone: 'warning' });
      return;
    }
    setAdminMasterToken(clean);
    setMasterTokenDraft('');
    setAuthHighlight(false);
    refreshAdminMode();
    setAuthFeedback({ text: 'Token maestro guardado en sessionStorage de esta pestaña.', tone: 'success' });
    void loadAdmins();
    void loadAudit();
  }

  async function handleRegisterAdminKey() {
    const cleanAdminId = adminIdDraft.trim();
    if (!isValidId(cleanAdminId)) {
      setAuthFeedback({ text: 'El ID de administrador solo admite letras, números, - o _ (máx. 64).', tone: 'error' });
      return;
    }
    setAuthBusy('register');
    setAuthFeedback(null);
    try {
      const key = adminKeyInfo && debouncedAdminId === cleanAdminId
        ? adminKeyInfo
        : await getOrCreateRoleKey('admin', cleanAdminId);
      setAdminKeyInfo(key);
      const res = await registerSchoolAdmin(schoolId, {
        adminId: cleanAdminId,
        publicJwk: key.publicJwk,
        status: 'active',
      });
      if (!res.data.ok) {
        handleAuthRejection(res.status, res.data.error);
        throw new Error(res.data.error ?? 'No se pudo registrar la clave de administrador.');
      }
      setAuthHighlight(false);
      setAuthFeedback({
        text: `Clave local "${cleanAdminId}" registrada en la escuela. Ahora podés pulsar "Iniciar sesión".`,
        tone: 'success',
      });
      void loadAdmins();
      void loadAudit();
    } catch (err) {
      setAuthFeedback({ text: err instanceof Error ? err.message : 'Error registrando la clave de admin.', tone: 'error' });
    } finally {
      setAuthBusy(null);
    }
  }

  async function handleAdminKeyLogin() {
    const cleanAdminId = adminIdDraft.trim();
    if (!isValidId(cleanAdminId)) {
      setAuthFeedback({ text: 'El ID de administrador solo admite letras, números, - o _ (máx. 64).', tone: 'error' });
      return;
    }
    setAuthBusy('login');
    setAuthFeedback(null);
    try {
      const key = adminKeyInfo && debouncedAdminId === cleanAdminId
        ? adminKeyInfo
        : await getOrCreateRoleKey('admin', cleanAdminId);
      setAdminKeyInfo(key);
      await operatorSession('admin', schoolId, schoolId, cleanAdminId, key.keyPair.privateKey, key.kid, true);
      setAdminMasterToken(null);
      saveAdminIdentity(schoolId, cleanAdminId, key.kid);
      setAuthHighlight(false);
      refreshAdminMode();
      setAuthFeedback({ text: `Sesión iniciada como administrador "${cleanAdminId}".`, tone: 'success' });
      void loadAdmins();
      void loadAudit();
    } catch (err) {
      setAuthFeedback({ text: err instanceof Error ? err.message : 'No se pudo iniciar sesión como administrador.', tone: 'error' });
    } finally {
      setAuthBusy(null);
    }
  }

  function handleAdminLogout() {
    setAdminMasterToken(null);
    clearAdminSession(schoolId);
    setMasterTokenDraft('');
    setAuthHighlight(false);
    refreshAdminMode();
    setAuthFeedback({ text: 'Sesión de administración cerrada en esta pestaña.', tone: 'info' });
    void loadAdmins();
    void loadAudit();
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const count = await importAliases(schoolId, file);
      setAliasVersion((v) => v + 1);
      setMsg({
        text: count > 0
          ? `${count} ${count === 1 ? 'nombre importado' : 'nombres importados'} localmente a este navegador.`
          : 'El archivo no contenía alias válidos para esta escuela.',
        tone: count > 0 ? 'success' : 'warning',
      });
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Error al importar alias.', tone: 'error' });
    }
    e.target.value = '';
  }

  function handleDownloadQr() {
    if (!qr) return;
    const a = document.createElement('a');
    a.href = qr.dataUrl;
    a.download = `aulafoco-qr-${schoolId}-${qr.studentId.slice(0, 10)}.png`;
    a.click();
  }

  const anyStudentAssigned = classrooms.some((c) => c.studentIds.length > 0);
  const steps: StepItem[] = [
    {
      label: 'Dar de alta alumno y QR',
      detail: students.length > 0 ? `${students.length} en el padrón` : 'Seudónimo sin datos personales',
      status: students.length > 0 ? 'done' : 'active',
    },
    {
      label: 'Asignar a un aula',
      detail: anyStudentAssigned ? 'Padrón de aula firmado' : 'Elegí un alumno y sumalo al aula',
      status: anyStudentAssigned ? 'done' : students.length > 0 ? 'active' : 'pending',
    },
    {
      label: 'Seguir con Tutor y Docente',
      detail: 'Firmar consentimiento y probar bloqueo',
      status: anyStudentAssigned ? 'active' : 'pending',
    },
  ];

  const classroomIdInvalid = classroomId.trim().length > 0 && !isValidId(classroomId.trim());
  const newSchoolIdInvalid = newSchoolId.trim().length > 0 && !isValidId(newSchoolId.trim());
  const qrExpired = qr ? qr.expiresAt <= Date.now() : false;

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Cabecera de la Escuela */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-navy-900 text-white flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
              <School className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-navy-900 tracking-tight truncate">
                  {loading ? 'Cargando escuela…' : schoolData?.name ?? schoolId}
                </h2>
                <Badge tone="accent">Paso 1 · Escuela</Badge>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Administración local sin datos personales: ID <span className="font-mono font-semibold text-slate-800">{schoolId}</span>.
                Las claves privadas nunca salen del servidor.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-2.5 shrink-0">
            {schoolData && (
              <div className="flex flex-col gap-1 text-[11px] bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 w-full sm:w-auto">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Clave escuela (kid):</span>
                  <span className="font-mono text-navy-900 font-semibold">{schoolData.schoolKid.slice(0, 12)}…</span>
                  <CopyButton text={schoolData.schoolKid} label="Copiar" size="xs" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Clave tiempo (kid):</span>
                  <span className="font-mono text-navy-900 font-semibold">{schoolData.timeKid.slice(0, 12)}…</span>
                  <CopyButton text={schoolData.timeKid} label="Copiar" size="xs" />
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => setShowNewSchool((v) => !v)}
              >
                Nueva escuela
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
                onClick={loadAll}
                aria-label="Actualizar datos de la escuela"
              >
                Actualizar
              </Button>
            </div>
          </div>
        </div>

        {showNewSchool && (
          <form
            onSubmit={handleCreateSchool}
            className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end animate-panel-in"
          >
            <div>
              <Label htmlFor="new-school-id" required>ID de escuela</Label>
              <Input
                id="new-school-id"
                value={newSchoolId}
                onChange={(e) => setNewSchoolId(e.target.value)}
                placeholder="escuela-norte"
                hasError={newSchoolIdInvalid}
                required
              />
              {newSchoolIdInvalid && <FieldHint error>Solo letras, números, - o _ (sin espacios).</FieldHint>}
            </div>
            <div>
              <Label htmlFor="new-school-name">Nombre institucional</Label>
              <Input
                id="new-school-name"
                value={newSchoolName}
                onChange={(e) => setNewSchoolName(e.target.value)}
                placeholder="Escuela N° 2 Norte"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" variant="navy" loading={creatingSchool} disabled={newSchoolIdInvalid}>
                Crear escuela
              </Button>
              <Button variant="ghost" onClick={() => setShowNewSchool(false)}>
                Cancelar
              </Button>
            </div>
          </form>
        )}
      </Card>

      <Stepper steps={steps} ariaLabel="Progreso de configuración escolar" />

      {/* Acceso de administración (colapsable; se abre y destaca automáticamente ante 401/403) */}
      <Card
        className={`overflow-hidden transition-all ${
          authHighlight
            ? 'border-amber-400 ring-2 ring-amber-200/80 bg-amber-50/30'
            : ''
        }`}
      >
        <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => {
              setAuthPanelOpen((v) => !v);
              if (authHighlight) setAuthHighlight(false);
            }}
            aria-expanded={authPanelOpen}
            aria-controls="admin-auth-panel-body"
            className="flex flex-wrap items-center gap-2.5 text-left min-w-0 flex-1"
          >
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                authHighlight
                  ? 'bg-amber-100 text-amber-900'
                  : adminMode.kind === 'dev_open'
                    ? 'bg-slate-100 text-slate-600'
                    : 'bg-emerald-50 text-emerald-700'
              }`}
              aria-hidden="true"
            >
              <Lock className="w-4 h-4" />
            </span>
            <span className="font-bold text-xs sm:text-sm text-navy-900">
              Acceso de administración
            </span>
            {adminMode.kind === 'master' ? (
              <Badge tone="navy" dot>Token maestro activo</Badge>
            ) : adminMode.kind === 'admin_key' ? (
              <Badge tone="success" dot>Admin: {adminMode.adminId}</Badge>
            ) : (
              <Badge tone={authHighlight ? 'warning' : 'neutral'} dot>
                {authHighlight ? 'Autenticación requerida' : 'Modo dev abierto'}
              </Badge>
            )}
            <span className="text-slate-400 ml-auto sm:ml-0" aria-hidden="true">
              {authPanelOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>

          {adminMode.kind !== 'dev_open' && (
            <Button
              size="sm"
              variant="outline"
              icon={<LogOut className="w-3.5 h-3.5" />}
              onClick={handleAdminLogout}
            >
              Cerrar sesión
            </Button>
          )}
        </div>

        {authPanelOpen && (
          <div
            id="admin-auth-panel-body"
            className="px-4 sm:px-5 pb-5 pt-3 border-t border-slate-200 bg-white space-y-4 animate-panel-in"
          >
            {authFeedback && (
              <Alert tone={authFeedback.tone} onDismiss={() => setAuthFeedback(null)}>
                {authFeedback.text}
              </Alert>
            )}

            <p className="text-xs text-slate-600 leading-relaxed">
              En servidores locales <code className="font-mono font-semibold text-slate-800">--dev</code> sin{' '}
              <code className="font-mono font-semibold text-slate-800">AF_ADMIN_TOKEN</code>, la administración queda abierta.
              En modo protegido, elegí el <strong>token maestro</strong> o una <strong>clave escolar ES256</strong>.
            </p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Opción A: Token maestro */}
              <form
                onSubmit={handleSaveMasterToken}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-navy-800" aria-hidden="true" />
                  <h3 className="text-xs sm:text-sm font-bold text-navy-900">
                    Opción A · Token maestro (<code className="font-mono">AF_ADMIN_TOKEN</code>)
                  </h3>
                </div>
                <div>
                  <Label htmlFor="admin-master-token">Token maestro</Label>
                  <Input
                    id="admin-master-token"
                    type="password"
                    autoComplete="off"
                    value={masterTokenDraft}
                    onChange={(e) => setMasterTokenDraft(e.target.value)}
                    placeholder={adminMode.kind === 'master' ? 'Token cargado (escribí otro para reemplazar)' : 'Pegá el token maestro'}
                  />
                  <FieldHint>
                    Se guarda solo en <code className="font-mono">sessionStorage</code> de esta pestaña. Nunca se muestra ni registra.
                  </FieldHint>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="navy" size="sm" icon={<Lock className="w-3.5 h-3.5" />}>
                    Usar token maestro
                  </Button>
                  {adminMode.kind === 'master' && (
                    <Button type="button" variant="outline" size="sm" onClick={handleAdminLogout}>
                      Quitar token
                    </Button>
                  )}
                </div>
              </form>

              {/* Opción B: Clave local ES256 de administrador escolar */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    <h3 className="text-xs sm:text-sm font-bold text-navy-900">
                      Opción B · Clave local ES256
                    </h3>
                  </div>
                  {adminKeyInfo && <CopyButton text={adminKeyInfo.kid} label="Copiar kid" size="xs" />}
                </div>
                <div>
                  <Label htmlFor="admin-key-id" required>ID de administrador (<code className="font-mono">adminId</code>)</Label>
                  <Input
                    id="admin-key-id"
                    type="text"
                    value={adminIdDraft}
                    onChange={(e) => setAdminIdDraft(e.target.value)}
                    hasError={adminIdDraft.trim().length > 0 && !isValidId(adminIdDraft.trim())}
                    placeholder="admin-escuela"
                  />
                  <FieldHint error={adminIdDraft.trim().length > 0 && !isValidId(adminIdDraft.trim())}>
                    {adminIdDraft.trim().length > 0 && !isValidId(adminIdDraft.trim())
                      ? 'Solo letras, números, - o _ (máx. 64).'
                      : loadingAdminKey
                        ? 'Preparando clave P-256 en este navegador…'
                        : adminKeyInfo
                          ? `Huella local (kid): ${adminKeyInfo.kid.slice(0, 18)}…`
                          : 'Ingresá un ID válido para generar o cargar la clave.'}
                  </FieldHint>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={authBusy === 'register'}
                    disabled={!isValidId(adminIdDraft.trim()) || loadingAdminKey}
                    onClick={handleRegisterAdminKey}
                  >
                    Registrar esta clave
                  </Button>
                  <Button
                    type="button"
                    variant="success"
                    size="sm"
                    loading={authBusy === 'login'}
                    disabled={!isValidId(adminIdDraft.trim()) || loadingAdminKey}
                    onClick={handleAdminKeyLogin}
                  >
                    Iniciar sesión
                  </Button>
                </div>

                {!adminsAuthRequired && registeredAdmins.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/80 space-y-1">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Administradores registrados en {schoolId}:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {registeredAdmins.map((a) => (
                        <span
                          key={a.adminId}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[11px] text-slate-700"
                        >
                          {a.adminId}
                          <span className={a.status === 'active' ? 'text-emerald-700' : 'text-amber-700'}>
                            ({a.status === 'active' ? 'activo' : 'susp.'})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>

      {loadError && (
        <Alert
          tone="error"
          title="No se pudo conectar con la escuela"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{loadError}</span>
            <Button size="sm" variant="outline" onClick={loadAll} icon={<RefreshCw className="w-3.5 h-3.5" />}>
              Reintentar
            </Button>
          </div>
        </Alert>
      )}

      {msg && (
        <Alert tone={msg.tone} onDismiss={() => setMsg(null)}>
          {msg.text}
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Columna izquierda: Alta, QR y padrón de alumnos */}
        <div className="lg:col-span-7 space-y-5">
          <Card className="p-5 sm:p-6">
            <CardHeader
              icon={<UserPlus className="w-5 h-5" />}
              title="Alta y enrolamiento presencial"
              subtitle="El legajo se envía una sola vez para generar un seudónimo HMAC y luego se descarta. El nombre visible queda únicamente en tu navegador."
              iconBg="bg-navy-50 text-navy-900"
            />

            <form onSubmit={handleEnroll} className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="admin-internal-id" required>ID interno (legajo o n.° de lista)</Label>
                <Input
                  id="admin-internal-id"
                  type="text"
                  value={internalId}
                  onChange={(e) => setInternalId(e.target.value)}
                  placeholder="alumno-1"
                  aria-describedby="admin-internal-hint"
                  required
                />
                <FieldHint id="admin-internal-hint">
                  Mismo ID interno siempre genera el mismo seudónimo.
                </FieldHint>
              </div>
              <div>
                <Label htmlFor="admin-display-name">Nombre visible (alias local)</Label>
                <Input
                  id="admin-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ej.: Juan Pérez"
                  aria-describedby="admin-alias-hint"
                />
                <FieldHint id="admin-alias-hint">
                  Privado: se guarda solo en este dispositivo.
                </FieldHint>
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" variant="navy" fullWidth loading={enrolling} icon={<QrIcon className="w-4 h-4" />}>
                  Dar de alta y generar QR presencial
                </Button>
              </div>
            </form>

            {qr && (
              <div
                id="qr-print-area"
                className="mt-5 p-5 rounded-2xl border border-navy-200 bg-navy-50/60 text-center space-y-3 animate-panel-in"
              >
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <QrIcon className="w-4 h-4 text-navy-800" aria-hidden="true" />
                  <h4 className="font-bold text-sm text-navy-900">
                    QR presencial para {label(qr.studentId)}
                  </h4>
                  <Badge tone={qrExpired ? 'danger' : 'accent'} className="tabular-nums">
                    {qrExpired ? 'Vencido' : `Vence en ${qrRemaining}`}
                  </Badge>
                </div>

                <div className="inline-block bg-white p-3 rounded-2xl border border-slate-200 shadow-sm">
                  <img
                    src={qr.dataUrl}
                    alt={`Código QR de enrolamiento para ${label(qr.studentId)}`}
                    className="w-52 h-52 sm:w-56 sm:h-56 mx-auto"
                  />
                </div>

                <p className="text-xs text-slate-700 max-w-md mx-auto leading-relaxed">
                  Un solo uso · vence a las{' '}
                  <strong className="tabular-nums">{new Date(qr.expiresAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</strong>.
                  Escanealo con la app Aula Foco Alumno. Si ya había un teléfono enrolado, quedará revocado.
                </p>

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1 print:hidden">
                  <Button size="sm" variant="outline" icon={<Download className="w-3.5 h-3.5" />} onClick={handleDownloadQr}>
                    Descargar PNG
                  </Button>
                  <Button size="sm" variant="outline" icon={<Printer className="w-3.5 h-3.5" />} onClick={() => window.print()}>
                    Imprimir
                  </Button>
                  <CopyButton text={qr.payloadJson} label="Copiar JSON QR" copiedLabel="JSON copiado" />
                  <Button size="sm" variant="outline" onClick={() => setQr(null)}>
                    Ocultar
                  </Button>
                </div>
              </div>
            )}
          </Card>

          <Card className="p-5 sm:p-6">
            <CardHeader
              icon={<Smartphone className="w-5 h-5" />}
              title={`Alumnos registrados (${students.length})`}
              subtitle="Seleccioná un alumno para asignarlo a un aula o emitir un QR nuevo."
              iconBg="bg-foco-50 text-foco-700"
              action={
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Download className="w-3.5 h-3.5" />}
                    onClick={() => exportAliases(schoolId)}
                    disabled={students.length === 0}
                  >
                    Exportar alias
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    icon={<Upload className="w-3.5 h-3.5" />}
                    onClick={() => fileInput.current?.click()}
                  >
                    Importar
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={handleImport}
                    aria-label="Importar archivo de alias JSON"
                  />
                </div>
              }
            />

            <div className="mt-4">
              {loading ? (
                <div className="space-y-2" aria-busy="true" aria-label="Cargando alumnos">
                  {[1, 2].map((i) => (
                    <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : students.length === 0 ? (
                <EmptyState
                  icon={<UserPlus className="w-5 h-5" />}
                  title="Todavía no hay alumnos en esta escuela"
                  description="Dá de alta el primero arriba para generar su seudónimo y su QR de enrolamiento presencial."
                  action={
                    <Button variant="secondary" size="sm" onClick={handleQuickDemoStudent} loading={enrolling}>
                      Cargar alumno de demo ({DEMO_ALIAS})
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2">
                  {students.map((s) => {
                    const isSelected = selectedStudent === s.studentId;
                    const isEditing = editingAliasFor === s.studentId;
                    const isConfirmingQr = confirmReQrFor === s.studentId;
                    return (
                      <div
                        key={s.studentId}
                        className={`rounded-xl border p-3 transition-colors ${
                          isSelected
                            ? 'border-navy-600 bg-navy-50/70 ring-1 ring-navy-200'
                            : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedStudent(s.studentId)}
                            aria-pressed={isSelected}
                            className="flex-1 min-w-[160px] text-left rounded-lg"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-navy-900">{label(s.studentId)}</span>
                              <Badge tone={s.deviceEnrolled ? 'success' : 'neutral'} dot>
                                {s.deviceEnrolled ? 'Teléfono enrolado' : 'Sin teléfono'}
                              </Badge>
                            </div>
                            <p className="font-mono text-[11px] text-slate-600 mt-0.5 break-all">{s.studentId}</p>
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <CopyButton text={s.studentId} label="ID" size="xs" />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<Pencil className="w-3.5 h-3.5" />}
                              onClick={() => {
                                setEditingAliasFor(s.studentId);
                                setAliasDraft(aliasOf(schoolId, s.studentId) ?? '');
                              }}
                              aria-label={`Editar alias de ${label(s.studentId)}`}
                            >
                              Alias
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<QrIcon className="w-3.5 h-3.5" />}
                              onClick={() => {
                                if (s.deviceEnrolled) {
                                  setConfirmReQrFor(s.studentId);
                                } else {
                                  handleNewQr(s.studentId);
                                }
                              }}
                            >
                              {s.deviceEnrolled ? 'Re-enrolar QR' : 'Ver QR'}
                            </Button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="mt-2.5 pt-2.5 border-t border-slate-200 flex flex-wrap items-center gap-2">
                            <Input
                              value={aliasDraft}
                              onChange={(e) => setAliasDraft(e.target.value)}
                              placeholder="Nombre visible local"
                              aria-label="Nuevo nombre visible local"
                              className="flex-1 min-w-[160px] py-1.5"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveAlias(s.studentId);
                                if (e.key === 'Escape') setEditingAliasFor(null);
                              }}
                            />
                            <Button size="sm" variant="navy" icon={<Check className="w-3.5 h-3.5" />} onClick={() => handleSaveAlias(s.studentId)}>
                              Guardar
                            </Button>
                            <Button size="sm" variant="ghost" icon={<X className="w-3.5 h-3.5" />} onClick={() => setEditingAliasFor(null)}>
                              Cancelar
                            </Button>
                          </div>
                        )}

                        {isConfirmingQr && (
                          <div className="mt-2.5 pt-2.5 border-t border-amber-200 bg-amber-50 -mx-3 -mb-3 p-3 rounded-b-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                            <span>Al escanear este nuevo QR, el teléfono actual de <strong>{label(s.studentId)}</strong> quedará revocado.</span>
                            <div className="flex gap-1.5">
                              <Button size="sm" variant="accent" onClick={() => handleNewQr(s.studentId)}>
                                Confirmar nuevo QR
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setConfirmReQrFor(null)}>
                                Cancelar
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Columna derecha: Aulas escolares */}
        <div className="lg:col-span-5 space-y-5">
          <Card className="p-5 sm:p-6 space-y-5">
            <CardHeader
              icon={<Users className="w-5 h-5" />}
              title="Aulas escolares"
              subtitle="Creá aulas y asigná al alumno seleccionado para emitir el padrón firmado."
              iconBg="bg-navy-50 text-navy-900"
            />

            <form onSubmit={handleCreateClassroom} className="space-y-3 bg-slate-50/80 border border-slate-200 rounded-xl p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="admin-class-id" required>ID del aula</Label>
                  <Input
                    id="admin-class-id"
                    type="text"
                    placeholder="aula-102"
                    value={classroomId}
                    onChange={(e) => setClassroomId(e.target.value)}
                    hasError={classroomIdInvalid}
                    required
                  />
                  {classroomIdInvalid && <FieldHint error>Formato inválido (sin espacios).</FieldHint>}
                </div>
                <div>
                  <Label htmlFor="admin-class-name" required>Nombre visible</Label>
                  <Input
                    id="admin-class-name"
                    type="text"
                    placeholder="5to Grado B"
                    value={classroomName}
                    onChange={(e) => setClassroomName(e.target.value)}
                    required
                  />
                </div>
              </div>
              <Button
                type="submit"
                variant="navy"
                size="sm"
                fullWidth
                loading={creatingClass}
                disabled={classroomIdInvalid}
                icon={<Plus className="w-4 h-4" />}
              >
                Crear aula
              </Button>
            </form>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                Aulas existentes ({classrooms.length})
              </h4>
              {classrooms.length === 0 ? (
                <EmptyState
                  icon={<Users className="w-5 h-5" />}
                  title="Sin aulas todavía"
                  description="Creá al menos un aula para que el docente pueda vincular su clave y controlar los teléfonos."
                />
              ) : (
                <div className="space-y-2.5">
                  {classrooms.map((c) => {
                    const alreadyIn = selectedStudent ? c.studentIds.includes(selectedStudent) : false;
                    return (
                      <div key={c.classroom_id} className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-navy-900">{c.name}</span>
                              <Badge tone="neutral">v{c.version}</Badge>
                            </div>
                            <p className="font-mono text-[11px] text-slate-600 mt-0.5">{c.classroom_id}</p>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 font-medium tabular-nums">
                              {c.teacherCount} {c.teacherCount === 1 ? 'docente' : 'docentes'}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 font-medium tabular-nums">
                              {c.studentIds.length} {c.studentIds.length === 1 ? 'alumno' : 'alumnos'}
                            </span>
                          </div>
                        </div>

                        {c.studentIds.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {c.studentIds.slice(0, 6).map((sid) => (
                              <span
                                key={sid}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-navy-50 text-navy-800 text-[11px] font-medium"
                              >
                                {label(sid)}
                              </span>
                            ))}
                            {c.studentIds.length > 6 && (
                              <span className="text-[11px] text-slate-500 px-1 py-0.5">
                                +{c.studentIds.length - 6} más
                              </span>
                            )}
                          </div>
                        )}

                        <Button
                          size="sm"
                          fullWidth
                          variant={alreadyIn ? 'outline' : 'secondary'}
                          disabled={!selectedStudent || alreadyIn}
                          loading={addingToClass === c.classroom_id}
                          onClick={() => selectedStudent && handleAddStudentToClass(c.classroom_id, selectedStudent)}
                          icon={alreadyIn ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Plus className="w-3.5 h-3.5" />}
                        >
                          {!selectedStudent
                            ? 'Seleccioná un alumno'
                            : alreadyIn
                              ? `${label(selectedStudent)} ya está en esta aula`
                              : `Agregar ${label(selectedStudent)}`}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Card>

          {onNavigate && (
            <Card className="p-5 bg-gradient-to-br from-navy-900 to-navy-800 border-navy-900 text-white">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0" aria-hidden="true">
                  <UserCheck className="w-5 h-5 text-foco-300" />
                </div>
                <div className="space-y-2 flex-1">
                  <h4 className="font-bold text-sm">¿Ya diste de alta al alumno y lo asignaste al aula?</h4>
                  <p className="text-xs text-navy-100 leading-relaxed">
                    El siguiente paso es registrar la clave del tutor y firmar la ventana horaria autorizada (Llave 1).
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('tutor')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-foco-300 hover:text-foco-200 transition-colors pt-1"
                  >
                    <span>Ir al Panel del Tutor</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Auditoría encadenada (Sprint 7) */}
      <Card className="p-5 sm:p-6 space-y-4">
        <CardHeader
          icon={<ScrollText className="w-5 h-5" />}
          title="Auditoría encadenada"
          subtitle="Registro append-only con hash SHA-256 encadenado de las acciones administrativas sobre esta escuela."
          iconBg="bg-navy-50 text-navy-900"
          action={
            <div className="flex flex-wrap items-center gap-2">
              {auditLoading ? (
                <Badge tone="neutral">Verificando…</Badge>
              ) : auditAuthRequired ? (
                <Badge tone="warning" dot>Requiere acceso admin</Badge>
              ) : auditChain ? (
                auditChain.valid ? (
                  <Badge tone="success" icon={<ShieldCheck className="w-3.5 h-3.5" />}>
                    Cadena íntegra · {auditChain.total} {auditChain.total === 1 ? 'evento' : 'eventos'}
                  </Badge>
                ) : (
                  <Badge tone="danger" icon={<ShieldAlert className="w-3.5 h-3.5" />}>
                    Cadena comprometida{auditChain.brokenAtSeq !== null ? ` · #${auditChain.brokenAtSeq}` : ''}
                  </Badge>
                )
              ) : (
                <Badge tone="neutral">Sin verificar</Badge>
              )}
              <Button
                size="sm"
                variant="secondary"
                loading={auditLoading}
                onClick={loadAudit}
                icon={<RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />}
              >
                Actualizar
              </Button>
            </div>
          }
        />

        {auditChain && !auditChain.valid && (
          <Alert tone="error" title="Alerta de integridad en la cadena de auditoría">
            Se detectó una inconsistencia en el encadenamiento de hashes
            {auditChain.brokenAtSeq !== null ? ` a partir del evento #${auditChain.brokenAtSeq}` : ''}.
            Revisá el almacenamiento del servidor antes de continuar con cambios administrativos.
          </Alert>
        )}

        {auditAuthRequired ? (
          <Alert tone="warning" title="Acceso de administración requerido">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Iniciá sesión con el token maestro o tu clave local ES256 para consultar los últimos eventos.</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAuthPanelOpen(true);
                  setAuthHighlight(true);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                Abrir acceso
              </Button>
            </div>
          </Alert>
        ) : auditError ? (
          <Alert tone="info">{auditError}</Alert>
        ) : auditLoading && auditEntries.length === 0 ? (
          <div className="space-y-2" aria-busy="true" aria-label="Cargando eventos de auditoría">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : auditEntries.length === 0 ? (
          <EmptyState
            icon={<ScrollText className="w-5 h-5" />}
            title="Sin eventos registrados todavía"
            description="Cada alta de alumno, emisión de QR, creación de aula, vinculación de tutor/docente o registro de admin quedará encadenado aquí."
          />
        ) : (
          <>
            {/* Escritorio: tabla compacta */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Acción</th>
                    <th className="py-2.5 px-3">Actor</th>
                    <th className="py-2.5 px-3">Objetivo</th>
                    <th className="py-2.5 px-3">Fecha y hora</th>
                    <th className="py-2.5 px-3">Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {auditEntries.map((entry) => {
                    const isBroken = auditChain && !auditChain.valid && auditChain.brokenAtSeq === entry.seq;
                    return (
                      <tr key={entry.seq} className={isBroken ? 'bg-rose-50/70' : 'hover:bg-slate-50/70'}>
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-500 tabular-nums whitespace-nowrap">
                          #{entry.seq}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-navy-900 whitespace-nowrap">
                          {entry.action}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px]">
                            {entry.actorRole}:{entry.actorId}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 max-w-[190px] truncate" title={entry.targetId ?? ''}>
                          {entry.targetId ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                          {formatDateTimeShort(entry.createdAt)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className="font-mono text-[11px] text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded"
                              title={entry.entryHash}
                            >
                              {entry.entryHash.slice(0, 12)}
                            </span>
                            <CopyButton text={entry.entryHash} label="Copiar" size="xs" />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Móvil: lista compacta */}
            <ul className="md:hidden space-y-2">
              {auditEntries.map((entry) => {
                const isBroken = auditChain && !auditChain.valid && auditChain.brokenAtSeq === entry.seq;
                return (
                  <li
                    key={entry.seq}
                    className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                      isBroken ? 'border-rose-300 bg-rose-50/70' : 'border-slate-200 bg-slate-50/50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-navy-900">
                        #{entry.seq} · {entry.action}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {formatDateTimeShort(entry.createdAt)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-700">
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono">
                        {entry.actorRole}:{entry.actorId}
                      </span>
                      {entry.targetId && (
                        <span className="font-mono text-slate-600 break-all">→ {entry.targetId}</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                      <span className="font-mono text-[11px] text-slate-600" title={entry.entryHash}>
                        hash: {entry.entryHash.slice(0, 12)}
                      </span>
                      <CopyButton text={entry.entryHash} label="Hash" size="xs" />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
