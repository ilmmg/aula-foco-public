import React, { useState, useEffect } from 'react';
import { Lock, Unlock, Users, Key, AlertCircle, CheckCircle2, Shield, RefreshCw } from 'lucide-react';
import { getOrCreateStoredKey, signJwsInBrowser, type EcPublicJwk } from '../crypto.ts';
import { api, operatorSession } from '../api.ts';
import { aliasOf } from '../aliases.ts';

export function TeacherView({ schoolId }: { schoolId: string }) {
  const [tid, setTid] = useState('docente-carlos');
  const [classroomId, setClassroomId] = useState('aula-101');
  const [keyInfo, setKeyInfo] = useState<{ keyPair: CryptoKeyPair; publicJwk: EcPublicJwk; kid: string } | null>(null);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => localStorage.getItem('af_active_session'));
  const [studentsStatus, setStudentsStatus] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [lastCmdToken, setLastCmdToken] = useState<string | null>(null);
  // Se consulta el estado solo con una sesión válida: sin ella, cada consulta intentaría iniciar
  // sesión y agotaría el límite de /api/auth. Se reactiva al vincular la clave al aula.
  const [polling, setPolling] = useState(true);

  useEffect(() => {
    initKey();
  }, [tid]);

  useEffect(() => {
    setPolling(true);
  }, [schoolId, classroomId, tid]);

  useEffect(() => {
    if (!keyInfo || !polling) return;
    fetchClassroomStatus();
    const interval = setInterval(fetchClassroomStatus, 2000);
    return () => clearInterval(interval);
  }, [schoolId, classroomId, keyInfo, polling]);

  function session() {
    return operatorSession('teacher', schoolId, classroomId, tid, keyInfo!.keyPair.privateKey);
  }

  async function initKey() {
    try {
      const k = await getOrCreateStoredKey(tid);
      setKeyInfo(k);
    } catch (e) {
      console.error(e);
    }
  }

  async function handleRegisterTeacher() {
    if (!keyInfo) return;
    setMsg(null);
    try {
      // Sin nombre: el servidor solo guarda el tid y la clave pública.
      const { data } = await api(`/schools/${schoolId}/classrooms/${classroomId}/teachers`, {
        body: { tid, publicJwk: keyInfo.publicJwk },
      });
      if (data.ok) {
        setMsg({ text: `Docente ${tid} registrado en el aula ${classroomId}`, type: 'success' });
        setPolling(true);
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function fetchClassroomStatus() {
    try {
      // El estado del aula exige la sesión de un docente registrado en ella.
      const { data } = await api(`/schools/${schoolId}/classrooms/${classroomId}/status`, { token: await session() });
      if (data.ok) {
        setStudentsStatus(data.acks);
      }
    } catch (e) {
      // Sin sesión (docente no vinculado a esta aula): dejar de consultar hasta vincular la clave.
      setPolling(false);
    }
  }

  async function handleLock(durationMinutes = 80) {
    if (!keyInfo) return;
    setMsg(null);
    try {
      const now = Date.now();
      const sessionId = 'sesion-' + Math.random().toString(36).substring(2, 10);
      const cmdId = 'cmd-' + Math.random().toString(36).substring(2, 10);
      const exp = now + durationMinutes * 60 * 1000;

      const payload = {
        v: 1,
        cmdId,
        schoolId,
        classroomId,
        tid,
        action: 'lock',
        sessionId,
        iat: now,
        exp,
      };

      const token = await signJwsInBrowser('af-cmd+jws', keyInfo.kid, payload, keyInfo.keyPair.privateKey);
      setLastCmdToken(token);

      const { data } = await api('/commands', { body: { token }, token: await session() });
      if (data.ok) {
        setActiveSessionId(sessionId);
        localStorage.setItem('af_active_session', sessionId);
        setMsg({ text: `Orden de bloqueo transmitida para ${durationMinutes} min (Sesión: ${sessionId})`, type: 'success' });
        fetchClassroomStatus();
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function handleUnlock() {
    if (!keyInfo) return;
    setMsg(null);
    try {
      const sessionId = activeSessionId ?? 'sesion-default';
      const cmdId = 'cmd-' + Math.random().toString(36).substring(2, 10);
      const now = Date.now();

      const payload = {
        v: 1,
        cmdId,
        schoolId,
        classroomId,
        tid,
        action: 'unlock',
        sessionId,
        iat: now,
      };

      const token = await signJwsInBrowser('af-cmd+jws', keyInfo.kid, payload, keyInfo.keyPair.privateKey);
      setLastCmdToken(token);

      const { data } = await api('/commands', { body: { token }, token: await session() });
      if (data.ok) {
        setActiveSessionId(null);
        localStorage.removeItem('af_active_session');
        setMsg({ text: 'Orden de desbloqueo transmitida a todos los teléfonos', type: 'success' });
        fetchClassroomStatus();
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  function renderStatusBadge(ack: any) {
    if (ack.locked === null) {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-500">
          {ack.deviceEnrolled ? 'Sin acuse todavía' : 'Sin teléfono enrolado'}
        </span>
      );
    }
    if (['ACCESSIBILITY_OFF', 'PLATFORM_AUTH_REVOKED', 'PROTECTION_DISABLED'].includes(ack.reason)) {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-orange-100 text-orange-800">
          Protección desactivada ({ack.reason})
        </span>
      );
    }
    if (ack.locked) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-800">
          <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse"></span>
          BLOQUEADO
        </span>
      );
    }
    if (ack.reason === 'OUTSIDE_AUTHORIZED_WINDOW') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
          Fuera de Horario Tutor
        </span>
      );
    }
    if (ack.reason === 'REVOKED_BY_GUARDIAN') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-800">
          Oposición de Tutor
        </span>
      );
    }
    if (ack.reason === 'NO_AUTHORIZATION') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
          Sin Autorización Tutor
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
        Libre
      </span>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Docente */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="w-6 h-6 text-blue-600" />
            <h2 className="text-xl font-bold text-slate-800">Panel del Docente — Control del Aula</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Solo podés bloquear teléfonos durante el horario escolar autorizado por los tutores.
          </p>
        </div>
        {keyInfo && (
          <div className="text-right text-xs">
            <span className="text-slate-600">Huella Docente: </span>
            <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">{keyInfo.kid.substring(0, 16)}...</span>
          </div>
        )}
      </div>

      {msg && (
        <div className={`p-4 rounded-lg flex items-center gap-2 text-sm ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          {msg.type === 'success' ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <AlertCircle className="w-5 h-5 text-rose-600" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Selector de Aula y Vinculación */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">ID del Docente</label>
          <input
            type="text"
            value={tid}
            onChange={(e) => setTid(e.target.value)}
            className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">ID del Aula</label>
          <input
            type="text"
            value={classroomId}
            onChange={(e) => setClassroomId(e.target.value)}
            className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
          />
        </div>
        <button
          onClick={handleRegisterTeacher}
          className="bg-slate-800 hover:bg-slate-900 text-white font-medium py-2 px-4 rounded-lg text-sm transition"
        >
          Vincular mi clave a este aula
        </button>
      </div>

      {/* BOTONES PRINCIPALES DE ACCIÓN */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-gradient-to-br from-rose-50 to-rose-100/40 p-6 rounded-2xl border-2 border-rose-200 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-rose-800 font-bold text-lg mb-2">
              <Lock className="w-6 h-6 text-rose-600" />
              <span>Bloquear Celulares del Salón</span>
            </div>
            <p className="text-xs text-rose-700/90 mb-4">
              Aplica un bloqueo temporal en los teléfonos de los alumnos de este aula hasta finalizar la clase.
            </p>
          </div>
          <button
            onClick={() => handleLock(80)}
            className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-4 px-6 rounded-xl text-base shadow-lg hover:shadow-rose-500/25 transition flex items-center justify-center gap-2"
          >
            <Lock className="w-5 h-5" />
            BLOQUEAR AHORA (80 min)
          </button>
        </div>

        <div className="bg-gradient-to-br from-emerald-50 to-emerald-100/40 p-6 rounded-2xl border-2 border-emerald-200 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-emerald-800 font-bold text-lg mb-2">
              <Unlock className="w-6 h-6 text-emerald-600" />
              <span>Desbloquear Salón</span>
            </div>
            <p className="text-xs text-emerald-700/90 mb-4">
              Levanta de inmediato el bloqueo en todos los teléfonos del aula.
            </p>
          </div>
          <button
            onClick={handleUnlock}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-4 px-6 rounded-xl text-base shadow-lg hover:shadow-emerald-500/25 transition flex items-center justify-center gap-2"
          >
            <Unlock className="w-5 h-5" />
            DESBLOQUEAR SALÓN
          </button>
        </div>
      </div>

      {/* MONITOR EN VIVO DE ALUMNOS */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-600" />
            <h3 className="font-semibold text-slate-800">Estado en Vivo de los Alumnos en {classroomId}</h3>
          </div>
          <button
            onClick={fetchClassroomStatus}
            className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Actualizar
          </button>
        </div>

        {studentsStatus.length === 0 ? (
          <div className="text-center py-8 text-slate-400 text-sm">
            No hay alumnos registrados o reportando acuses en este aula todavía.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500 text-xs uppercase border-y">
                <tr>
                  <th className="py-2.5 px-3">Alumno</th>
                  <th className="py-2.5 px-3">Teléfono</th>
                  <th className="py-2.5 px-3">Estado</th>
                  <th className="py-2.5 px-3">Bloqueado Hasta</th>
                  <th className="py-2.5 px-3">Calidad Reloj</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {studentsStatus.map((s) => (
                  <tr key={s.studentId} className="hover:bg-slate-50/50">
                    <td className="py-3 px-3 font-medium text-slate-800">{aliasOf(schoolId, s.studentId) ?? 'Sin nombre local'} <span className="text-xs text-slate-400 font-mono">({s.studentId})</span></td>
                    <td className="py-3 px-3 text-xs text-slate-500">{s.deviceEnrolled ? 'Enrolado' : '—'}</td>
                    <td className="py-3 px-3">{renderStatusBadge(s)}</td>
                    <td className="py-3 px-3 text-xs text-slate-600">
                      {s.lockedUntil ? new Date(s.lockedUntil).toLocaleTimeString() : '—'}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono text-slate-500">{s.quality ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {lastCmdToken && (
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <h4 className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1">Última Orden Firmada (af-cmd+jws)</h4>
          <p className="font-mono text-xs text-slate-600 bg-slate-50 p-2 rounded border break-all select-all">
            {lastCmdToken}
          </p>
        </div>
      )}
    </div>
  );
}
