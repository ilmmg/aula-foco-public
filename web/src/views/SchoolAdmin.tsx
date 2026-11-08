import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { School, UserPlus, Users, QrCode as QrIcon, CheckCircle2, AlertCircle } from 'lucide-react';

export function SchoolAdmin({ schoolId }: { schoolId: string }) {
  const [schoolData, setSchoolData] = useState<any>(null);
  const [studentId, setStudentId] = useState('alumno-1');
  const [studentName, setStudentName] = useState('Juan Pérez');
  const [deviceId, setDeviceId] = useState('celular-alumno-1');
  const [enrolledStudent, setEnrolledStudent] = useState<any>(null);
  const [qrCodeUrl, setQrCodeUrl] = useState<string | null>(null);

  const [classroomId, setClassroomId] = useState('aula-101');
  const [classroomName, setClassroomName] = useState('5to Grado A');
  const [classrooms, setClassrooms] = useState<any[]>([]);

  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    fetchSchool();
    fetchClassrooms();
  }, [schoolId]);

  async function fetchSchool() {
    try {
      const res = await fetch(`/api/schools/${schoolId}`);
      const data = await res.json();
      if (data.ok) setSchoolData(data.school);
    } catch (e) {
      console.error(e);
    }
  }

  async function fetchClassrooms() {
    try {
      const res = await fetch(`/api/schools/${schoolId}/classrooms`);
      const data = await res.json();
      if (data.ok) setClassrooms(data.classrooms);
    } catch (e) {
      console.error(e);
    }
  }

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await fetch('/api/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schoolId, studentId, name: studentName, deviceId }),
      });
      const data = await res.json();
      if (data.ok) {
        setEnrolledStudent(data.enrollment);
        const url = await QRCode.toDataURL(data.qrData, { width: 280, margin: 2 });
        setQrCodeUrl(url);
        setMsg({ text: `Alumno ${studentName} enrolado con éxito`, type: 'success' });
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function handleCreateClassroom(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch(`/api/schools/${schoolId}/classrooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classroomId, name: classroomName }),
      });
      const data = await res.json();
      if (data.ok) {
        setMsg({ text: `Aula ${classroomName} creada`, type: 'success' });
        fetchClassrooms();
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function handleAddStudentToClass(cId: string, sId: string) {
    try {
      const res = await fetch(`/api/schools/${schoolId}/classrooms/${cId}/students`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: sId }),
      });
      const data = await res.json();
      if (data.ok) {
        setMsg({ text: `Alumno ${sId} agregado al aula ${cId}`, type: 'success' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  return (
    <div className="space-y-6">
      {/* Encabezado Escuela */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <School className="w-6 h-6 text-indigo-600" />
            <h2 className="text-xl font-bold text-slate-800">
              {schoolData ? schoolData.name : 'Cargando...'}
            </h2>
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
        {/* Formulario Enrolamiento */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <UserPlus className="w-5 h-5 text-indigo-600" />
            <h3 className="font-semibold text-slate-800">Enrolamiento de Alumno (Generar QR)</h3>
          </div>
          <form onSubmit={handleEnroll} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">ID del Alumno</label>
              <input
                type="text"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre Completo</label>
              <input
                type="text"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">ID del Dispositivo (Celular)</label>
              <input
                type="text"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2 px-4 rounded-lg text-sm transition"
            >
              Enrolar y Generar Código QR
            </button>
          </form>

          {/* Mostrar QR si fue generado */}
          {qrCodeUrl && (
            <div className="mt-6 p-4 border border-indigo-100 bg-indigo-50/50 rounded-xl text-center">
              <div className="flex items-center justify-center gap-2 mb-2 text-indigo-900 font-semibold text-sm">
                <QrIcon className="w-4 h-4" />
                <span>QR de Enrolamiento Presencial</span>
              </div>
              <img src={qrCodeUrl} alt="QR Enrolamiento" className="mx-auto rounded-lg shadow-sm border border-slate-200" />
              <p className="text-xs text-slate-600 mt-2">
                Escaneá este código desde la app del alumno para cargar las anclas de confianza.
              </p>
            </div>
          )}
        </div>

        {/* Gestión de Aulas */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-6">
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Users className="w-5 h-5 text-indigo-600" />
              <h3 className="font-semibold text-slate-800">Aulas Escolares</h3>
            </div>
            <form onSubmit={handleCreateClassroom} className="flex gap-2">
              <input
                type="text"
                placeholder="ID Aula (ej: aula-101)"
                value={classroomId}
                onChange={(e) => setClassroomId(e.target.value)}
                className="w-1/3 px-3 py-2 border rounded-lg text-sm bg-slate-50"
                required
              />
              <input
                type="text"
                placeholder="Nombre (ej: 5to Grado A)"
                value={classroomName}
                onChange={(e) => setClassroomName(e.target.value)}
                className="w-1/2 px-3 py-2 border rounded-lg text-sm bg-slate-50"
                required
              />
              <button
                type="submit"
                className="bg-slate-800 hover:bg-slate-900 text-white font-medium px-3 py-2 rounded-lg text-sm"
              >
                Crear
              </button>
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
                    onClick={() => handleAddStudentToClass(c.classroom_id, studentId)}
                    className="text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium px-2.5 py-1.5 rounded border border-indigo-200 transition"
                  >
                    + Agregar a {studentId}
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
