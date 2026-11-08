import React, { useState } from 'react';
import { Shield, School, UserCheck, GraduationCap, Smartphone } from 'lucide-react';
import { SchoolAdmin } from './views/SchoolAdmin.tsx';
import { TutorView } from './views/TutorView.tsx';
import { TeacherView } from './views/TeacherView.tsx';
import { StudentSimulator } from './views/StudentSimulator.tsx';

export function App() {
  const [activeTab, setActiveTab] = useState<'admin' | 'tutor' | 'teacher' | 'simulator'>('simulator');
  const [schoolId, setSchoolId] = useState('escuela-demo');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-md shadow-indigo-200">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-bold text-lg text-slate-800 leading-tight">Aula Foco</h1>
              <p className="text-xs text-slate-500">Control parental escolar — Protocolo de Dos Llaves</p>
            </div>
          </div>

          {/* Selector de Pestaña */}
          <nav className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              onClick={() => setActiveTab('admin')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'admin'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <School className="w-4 h-4" />
              <span>Escuela</span>
            </button>
            <button
              onClick={() => setActiveTab('tutor')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'tutor'
                  ? 'bg-white text-emerald-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="w-4 h-4" />
              <span>Tutor</span>
            </button>
            <button
              onClick={() => setActiveTab('teacher')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'teacher'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GraduationCap className="w-4 h-4" />
              <span>Docente</span>
            </button>
            <button
              onClick={() => setActiveTab('simulator')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'simulator'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-indigo-600 hover:text-indigo-900'
              }`}
            >
              <Smartphone className="w-4 h-4" />
              <span>Simulador Alumno</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8">
        {activeTab === 'admin' && <SchoolAdmin schoolId={schoolId} />}
        {activeTab === 'tutor' && <TutorView schoolId={schoolId} />}
        {activeTab === 'teacher' && <TeacherView schoolId={schoolId} />}
        {activeTab === 'simulator' && <StudentSimulator schoolId={schoolId} />}
      </main>

      <footer className="border-t border-slate-200 py-4 text-center text-xs text-slate-400 bg-white">
        Aula Foco v1.0 — Núcleo criptográfico seguro ES256 &middot; Sin perfil MDM invasivo
      </footer>
    </div>
  );
}
export default App;
