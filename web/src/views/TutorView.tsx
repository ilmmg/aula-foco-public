import React, { useState, useEffect } from 'react';
import { KeyRound, ShieldCheck, ShieldAlert, CheckCircle2, AlertCircle, Clock } from 'lucide-react';
import { getOrCreateStoredKey, signJwsInBrowser, type EcPublicJwk } from '../crypto.ts';
import { api, demoStudentId, operatorSession } from '../api.ts';
import { aliasOf } from '../aliases.ts';

export function TutorView({ schoolId }: { schoolId: string }) {
  const [gid, setGid] = useState('tutor-mama');
  const [studentId, setStudentId] = useState('');
  const [keyInfo, setKeyInfo] = useState<{ keyPair: CryptoKeyPair; publicJwk: EcPublicJwk; kid: string } | null>(null);
  const [isRegistered, setIsRegistered] = useState(false);
  const [seq, setSeq] = useState(1);
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [lastToken, setLastToken] = useState<string | null>(null);

  useEffect(() => {
    initKey();
  }, [gid]);

  // Demo: el alumno de prueba (su seudónimo lo calcula el servidor).
  useEffect(() => {
    demoStudentId(schoolId).then(setStudentId).catch(() => {});
  }, [schoolId]);

  async function relay(path: string, token: string) {
    const session = await operatorSession('guardian', schoolId, studentId, gid, keyInfo!.keyPair.privateKey);
    return (await api(path, { body: { token }, token: session })).data;
  }

  async function initKey() {
    try {
      const k = await getOrCreateStoredKey(gid);
      setKeyInfo(k);
    } catch (e) {
      console.error(e);
    }
  }

  async function handleRegisterTutor() {
    if (!keyInfo) return;
    setMsg(null);
    try {
      // Sin nombre: el servidor solo guarda el gid y la clave pública.
      const { data } = await api(`/schools/${schoolId}/students/${studentId}/guardians`, {
        body: { gid, publicJwk: keyInfo.publicJwk, status: 'active' },
      });
      if (data.ok) {
        setIsRegistered(true);
        setMsg({ text: 'Clave del tutor registrada exitosamente en el padrón escolar', type: 'success' });
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  // Genera ventanas horarias de Lunes a Viernes para la semana actual en UTC
  function generateWeeklyWindows(startHour = 8, endHour = 13): [number, number][] {
    const windows: [number, number][] = [];
    const now = new Date();
    // Encuentra el lunes de esta semana
    const day = now.getDay();
    const diffToMonday = (day === 0 ? -6 : 1) - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    monday.setHours(0, 0, 0, 0);

    for (let i = 0; i < 5; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);

      const start = new Date(d);
      start.setHours(startHour, 0, 0, 0);

      const end = new Date(d);
      end.setHours(endHour, 0, 0, 0);

      windows.push([start.getTime(), end.getTime()]);
    }
    return windows;
  }

  async function handleSignGrant() {
    if (!keyInfo) return;
    setMsg(null);
    try {
      const now = Date.now();
      const nextSeq = seq + 1;
      const windows = generateWeeklyWindows(8, 13);
      const validFrom = windows[0][0] - 3600000;
      const validUntil = windows[windows.length - 1][1] + 3600000;

      const payload = {
        v: 1,
        gid,
        schoolId,
        studentId,
        seq: nextSeq,
        iat: now,
        validFrom,
        validUntil,
        windows,
      };

      // Firma criptográfica en el navegador con Web Crypto API
      const token = await signJwsInBrowser('af-grant+jws', keyInfo.kid, payload, keyInfo.keyPair.privateKey);
      setLastToken(token);

      // Envío al backend para relevo, con la sesión firmada del tutor
      const data = await relay('/grants', token);
      if (data.ok) {
        setSeq(nextSeq);
        setMsg({ text: `Autorización firmada y transmitida (secuencia ${nextSeq}). Ventana: Lun-Vie 8:00-13:00`, type: 'success' });
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  async function handleSignRevocation() {
    if (!keyInfo) return;
    setMsg(null);
    try {
      const now = Date.now();
      const nextSeq = seq + 1;
      const payload = {
        v: 1,
        gid,
        schoolId,
        studentId,
        seq: nextSeq,
        iat: now,
      };

      const token = await signJwsInBrowser('af-revoke+jws', keyInfo.kid, payload, keyInfo.keyPair.privateKey);
      setLastToken(token);

      const data = await relay('/revocations', token);
      if (data.ok) {
        setSeq(nextSeq);
        setMsg({ text: `Revocación / Oposición expresa firmada (secuencia ${nextSeq}). El teléfono NO podrá bloquearse.`, type: 'error' });
      } else {
        setMsg({ text: data.error, type: 'error' });
      }
    } catch (e: any) {
      setMsg({ text: e.message, type: 'error' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <KeyRound className="w-6 h-6 text-emerald-600" />
          <h2 className="text-xl font-bold text-slate-800">Panel del Tutor (Llave 1 de Consentimiento)</h2>
        </div>
        <p className="text-xs text-slate-500">
          El docente solo puede bloquear el teléfono si el tutor firma una autorización horaria con su clave criptográfica privada.
        </p>

        {keyInfo && (
          <div className="mt-4 p-3 bg-slate-50 border rounded-lg flex items-center justify-between text-xs">
            <div>
              <span className="font-semibold text-slate-700">Clave del Tutor:</span>{' '}
              <span className="font-mono text-slate-600">{keyInfo.kid}</span>
            </div>
            <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-medium">ES256 en navegador</span>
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
        {/* Identidad y Registro */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h3 className="font-semibold text-slate-800">1. Identidad y Vinculación</h3>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">ID del Tutor</label>
            <input
              type="text"
              value={gid}
              onChange={(e) => setGid(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Alumno (hijo/a){studentId && aliasOf(schoolId, studentId) ? `: ${aliasOf(schoolId, studentId)}` : ''}
            </label>
            <input
              type="text"
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg text-sm bg-slate-50"
            />
          </div>
          <button
            onClick={handleRegisterTutor}
            className="w-full bg-slate-800 hover:bg-slate-900 text-white font-medium py-2 px-4 rounded-lg text-sm transition"
          >
            Registrar mi clave en el padrón escolar
          </button>
        </div>

        {/* Acciones de Firma */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h3 className="font-semibold text-slate-800">2. Declaración de Consentimiento</h3>
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
            <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Horario Escolar Autorizado:</strong>
              <div>Lunes a Viernes de 08:00 a 13:00 hs. Fuera de este rango, el teléfono del alumno se desbloquea de inmediato sin importar lo que ordene el docente.</div>
            </div>
          </div>

          <div className="pt-2 space-y-2">
            <button
              onClick={handleSignGrant}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3 px-4 rounded-lg text-sm flex items-center justify-center gap-2 shadow-sm transition"
            >
              <ShieldCheck className="w-5 h-5" />
              Firmar y Habilitar Bloqueo (af-grant)
            </button>

            <button
              onClick={handleSignRevocation}
              className="w-full bg-rose-600 hover:bg-rose-700 text-white font-semibold py-2.5 px-4 rounded-lg text-sm flex items-center justify-center gap-2 transition"
            >
              <ShieldAlert className="w-5 h-5" />
              Revocar / Oponerme (Art. 641 CCyC)
            </button>
          </div>
        </div>
      </div>

      {lastToken && (
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <h4 className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1">Último Token JWS Emitido</h4>
          <p className="font-mono text-xs text-slate-600 bg-slate-50 p-2 rounded border break-all select-all">
            {lastToken}
          </p>
        </div>
      )}
    </div>
  );
}
