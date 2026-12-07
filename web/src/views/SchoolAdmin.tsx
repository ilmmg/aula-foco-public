import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { School, UserPlus, Users, QrCode as QrIcon, CheckCircle2, AlertCircle, Download, Upload } from 'lucide-react';
import { api, DEMO_ALIAS, DEMO_INTERNAL_ID } from '../api.ts';
import { aliasOf, exportAliases, importAliases, setAlias } from '../aliases.ts';

export function SchoolAdmin({ schoolId }: { schoolId: string }) {
  const [schoolData, setSchoolData] = useState<any>(null);
  const [internalId, setInternalId] = useState(DEMO_INTERNAL_ID);
  const [displayName, setDisplayName] = useState(DEMO_ALIAS);
  const [students, setStudents] = useState<Array<{ studentId: string; deviceEnrolled: boolean }>>([]);
  const [selectedStudent, setSelectedStudent] = useState<string | null>(null);
  const [qr, setQr] = useState<{ url: string; studentId: string; expiresAt: number } | null>(null);

  const [classroomId, setClassroomId] = useState('aula-101');
  const [classroomName, setClassroomName] = useState('5to Grado A');
  const [classrooms, setClassrooms] = useState<any[]>([]);

  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchSchool();
    fetchClassrooms();
    fetchStudents();
  }, [schoolId]);

  async function fetchSchool() {
    const { data } = await api(`/schools/${schoolId}`);
    if (data.ok) setSchoolData(data.school);
  }

  async function fetchClassrooms() {
    const { data } = await api(`/schools/${schoolId}/classrooms`);
    if (data.ok) setClassrooms(data.classrooms);
  }

  async function fetchStudents() {
    const { data } = await api(`/schools/${schoolId}/students`);
    if (data.ok) setStudents(data.students);
  }

  function label(studentId: string) {
    return aliasOf(schoolId, studentId) ?? studentId;
  }

  async function issueQr(studentId: string) {
    const { data } = await api(`/schools/${schoolId}/students/${studentId}/enrollment-tickets`, { body: {} });
    if (!data.ok) throw new Error(data.error);
    // El teléfono necesita saber a qué servidor conectarse: se agrega la dirección de este portal
    // (en desarrollo, Vite reenvía /api y /ws al backend).
    const qrData = JSON.stringify({ ...JSON.parse(data.qrData), url: window.location.origin });
    const url = await QRCode.toDataURL(qrData, { width: 280, margin: 2 });
    setQr({ url, studentId, expiresAt: data.expiresAt });
  }

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      // Al servidor solo va el ID interno, que descarta tras calcular el seudónimo. El nombre queda acá.
      const { data } = await api(`/schools/${schoolId}/students`, { body: { internalId } });
      if (!data.ok) throw new Error(data.error);
      if (displayName.trim()) setAlias(schoolId, data.studentId, displayName.trim());
      setSelectedStudent(data.studentId);
      await issueQr(data.studentId);
      await fetchStudents();
      setMsg({ text: `Alta de ${displayName || internalId}: seudónimo ${data.studentId}. QR listo.`, type: 'success' });
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function handleNewQr(studentId: string) {
    setMsg(null);
    try {
      setSelectedStudent(studentId);
      await issueQr(studentId);
      setMsg({ text: `QR nuevo para ${label(studentId)}. Al usarlo, el teléfono anterior queda revocado.`, type: 'success' });
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function handleCreateClassroom(e: React.FormEvent) {
    e.preventDefault();
    const { data } = await api(`/schools/${schoolId}/classrooms`, { body: { classroomId, name: classroomName } });
    if (data.ok) {
      setMsg({ text: `Aula ${classroomName} creada`, type: 'success' });
      fetchClassrooms();
    } else {
      setMsg({ text: data.error, type: 'error' });
    }
  }

  async function handleAddStudentToClass(cId: string, sId: string) {
    const { data } = await api(`/schools/${schoolId}/classrooms/${cId}/students`, { body: { studentId: sId } });
    setMsg(data.ok ? { text: `${label(sId)} agregado al aula ${cId}`, type: 'success' } : { text: data.error, type: 'error' });
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const n = await importAliases(schoolId, file);
      setMsg({ text: `${n} nombres importados a este navegador`, type: 'success' });
      fetchStudents();
    } catch (err: any) {
      setMsg({ text: err.message, type: 'error' });
    }
    e.target.value = '';
  }

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <School className="w-6 h-6 text-indigo-600" />
            <h2 className="text-xl font-bold text-slate-800">{schoolData ? schoolData.name : 'Cargando...'}</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">ID: {schoolId}</p>
        </div>
        {schoolData && (
          <div className="text-right text-xs">
            <div className="text-slate-600">Huella Escuela (kid): <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">{schoolData.schoolKid?.substring(0, 16)}...</span></div>
            <div className="text-slate-600 mt-1">Huella Tiempo (kid): <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">{schoolData.timeKid?.substring(0, 16)}...</span></div>
          </div>
        )}
      </div>

      {msg && (
        <div className={`p-4 rounded-lg flex items-center gap-2 text-sm ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          {msg.type === 'success' ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <AlertCircle className="w-5 h-5 text-rose-600" />}
          <span>{msg.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <UserPlus className="w-5 h-5 text-indigo-600" />
            <h3 className="font-semibold text-slate-800">Alta y enrolamiento de alumno</h3>
          </div>
          <form onSubmit={handleEnroll} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">ID interno de la escuela (legajo, número de lista)</label>
              <input type="text" value={internalId} onChange={(e) => setInternalId(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50" required />
              <p className="text-[11px] text-slate-400 mt-1">Se envía una vez para calcular el seudónimo; el servidor no lo guarda.</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre visible (solo en este navegador)</label>
              <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50" />
              <p className="text-[11px] text-slate-400 mt-1">Nunca se envía al servidor. Se comparte con el archivo de alias.</p>
            </div>
            <button type="submit" className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2 px-4 rounded-lg text-sm transition">
              Dar de alta y generar QR
            </button>
          </form>

          {qr && (
            <div className="mt-6 p-4 border border-indigo-100 bg-indigo-50/50 rounded-xl text-center">
              <div className="flex items-center justify-center gap-2 mb-2 text-indigo-900 font-semibold text-sm">
                <QrIcon className="w-4 h-4" />
                <span>QR presencial para {label(qr.studentId)}</span>
              </div>
              <img src={qr.url} alt="QR Enrolamiento" className="mx-auto rounded-lg shadow-sm border border-slate-200" />
              <p className="text-xs text-slate-600 mt-2">
                Un solo uso, vence a las {new Date(qr.expiresAt).toLocaleTimeString()}. Escanearlo con el teléfono del alumno.
              </p>
            </div>
          )}

          <div className="mt-6">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Alumnos</h4>
              <div className="flex gap-2">
                <button onClick={() => exportAliases(schoolId)} className="text-xs flex items-center gap-1 text-slate-600 hover:text-slate-900">
                  <Download className="w-3.5 h-3.5" /> Exportar alias
                </button>
                <button onClick={() => fileInput.current?.click()} className="text-xs flex items-center gap-1 text-slate-600 hover:text-slate-900">
                  <Upload className="w-3.5 h-3.5" /> Importar
                </button>
                <input ref={fileInput} type="file" accept="application/json" className="hidden" onChange={handleImport} />
              </div>
            </div>
            <div className="space-y-1.5">
              {students.map((s) => (
                <div
                  key={s.studentId}
                  onClick={() => setSelectedStudent(s.studentId)}
                  className={`p-2 border rounded-lg flex items-center justify-between text-xs cursor-pointer ${selectedStudent === s.studentId ? 'border-indigo-400 bg-indigo-50' : 'bg-slate-50'}`}
                >
                  <div>
                    <span className="font-semibold text-slate-800">{aliasOf(schoolId, s.studentId) ?? 'Sin nombre local'}</span>
                    <span className="text-slate-400 ml-2 font-mono">{s.studentId}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={s.deviceEnrolled ? 'text-emerald-700' : 'text-slate-400'}>{s.deviceEnrolled ? 'Teléfono enrolado' : 'Sin teléfono'}</span>
                    <button onClick={(e) => { e.stopPropagation(); handleNewQr(s.studentId); }} className="text-indigo-700 hover:underline">
                      Nuevo QR
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Users className="w-5 h-5 text-indigo-600" />
              <h3 className="font-semibold text-slate-800">Aulas Escolares</h3>
            </div>
            <form onSubmit={handleCreateClassroom} className="flex gap-2">
              <input type="text" placeholder="ID Aula (ej: aula-101)" value={classroomId} onChange={(e) => setClassroomId(e.target.value)} className="w-1/3 px-3 py-2 border rounded-lg text-sm bg-slate-50" required />
              <input type="text" placeholder="Nombre (ej: 5to Grado A)" value={classroomName} onChange={(e) => setClassroomName(e.target.value)} className="w-1/2 px-3 py-2 border rounded-lg text-sm bg-slate-50" required />
              <button type="submit" className="bg-slate-800 hover:bg-slate-900 text-white font-medium px-3 py-2 rounded-lg text-sm">Crear</button>
            </form>
          </div>

          <div>
            <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Aulas Existentes</h4>
            <div className="space-y-2">
              {classrooms.map((c) => (
                <div key={c.classroom_id} className="p-3 border rounded-lg bg-slate-50 flex items-center justify-between">
                  <div>
                    <span className="font-semibold text-sm text-slate-800">{c.name}</span>
                    <span className="text-xs text-slate-500 ml-2 font-mono">({c.classroom_id})</span>
                  </div>
                  <button
                    disabled={!selectedStudent}
                    onClick={() => selectedStudent && handleAddStudentToClass(c.classroom_id, selectedStudent)}
                    className="text-xs bg-indigo-50 hover:bg-indigo-100 disabled:opacity-40 text-indigo-700 font-medium px-2.5 py-1.5 rounded border border-indigo-200 transition"
                  >
                    + Agregar {selectedStudent ? label(selectedStudent) : 'alumno seleccionado'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
