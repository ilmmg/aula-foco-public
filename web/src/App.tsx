import React, { useState, useEffect, useCallback, useRef } from 'react';
import { GraduationCap, School, Smartphone, UserCheck, Wifi, WifiOff } from 'lucide-react';
import logoMark from './assets/logo-mark.webp';
import { api, type SchoolSummary } from './api.ts';
import { SchoolAdmin } from './views/SchoolAdmin.tsx';
import { TutorView } from './views/TutorView.tsx';
import { TeacherView } from './views/TeacherView.tsx';
import { StudentSimulator } from './views/StudentSimulator.tsx';

type TabKey = 'admin' | 'tutor' | 'teacher' | 'simulator';

const TABS: ReadonlyArray<{
  readonly key: TabKey;
  readonly hash: string;
  readonly step: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: React.ComponentType<{ className?: string }>;
  readonly activeClass: string;
}> = [
  {
    key: 'admin',
    hash: '#escuela',
    step: '1',
    label: 'Escuela',
    shortLabel: 'Escuela',
    icon: School,
    activeClass: 'bg-navy-900 text-white shadow-sm',
  },
  {
    key: 'tutor',
    hash: '#tutor',
    step: '2',
    label: 'Tutor',
    shortLabel: 'Tutor',
    icon: UserCheck,
    activeClass: 'bg-emerald-700 text-white shadow-sm',
  },
  {
    key: 'teacher',
    hash: '#docente',
    step: '3',
    label: 'Docente',
    shortLabel: 'Docente',
    icon: GraduationCap,
    activeClass: 'bg-navy-700 text-white shadow-sm',
  },
  {
    key: 'simulator',
    hash: '#simulador',
    step: '4',
    label: 'Simulador Alumno',
    shortLabel: 'Simulador',
    icon: Smartphone,
    activeClass: 'bg-foco-600 text-white shadow-sm',
  },
];

function tabFromHash(): TabKey {
  const hash = window.location.hash.toLowerCase();
  const match = TABS.find((t) => t.hash === hash);
  return match ? match.key : 'admin';
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>(tabFromHash);
  const [schoolId, setSchoolId] = useState('escuela-demo');
  const [schools, setSchools] = useState<SchoolSummary[]>([]);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const loadSchools = useCallback(async () => {
    const res = await api<{ ok: boolean; schools?: SchoolSummary[] }>('/schools');
    if (res.data.ok && res.data.schools) {
      setBackendOnline(true);
      setSchools(res.data.schools);
      if (res.data.schools.length > 0) {
        setSchoolId((prev) =>
          res.data.schools!.some((s) => s.id === prev) ? prev : res.data.schools![0].id,
        );
      }
    } else {
      setBackendOnline(false);
    }
  }, []);

  useEffect(() => {
    loadSchools();
  }, [loadSchools]);

  useEffect(() => {
    const onHashChange = () => setActiveTab(tabFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((tab: TabKey) => {
    setActiveTab(tab);
    const target = TABS.find((t) => t.key === tab);
    if (target && window.location.hash !== target.hash) {
      window.history.replaceState(null, '', target.hash);
    }
  }, []);

  function handleSchoolCreated(newId: string) {
    setSchoolId(newId);
    loadSchools();
  }

  function handleTabKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = (idx + 1) % TABS.length;
      navigate(TABS[next].key);
      tabRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = (idx - 1 + TABS.length) % TABS.length;
      navigate(TABS[prev].key);
      tabRefs.current[prev]?.focus();
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <a
        href="#contenido-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-navy-900 focus:text-white focus:px-4 focus:py-2 focus:rounded-xl focus:text-sm focus:font-semibold"
      >
        Saltar al contenido principal
      </a>

      {/* Barra superior institucional */}
      <header className="bg-white/95 backdrop-blur-md border-b border-slate-200/90 sticky top-0 z-30 shadow-[0_1px_2px_rgba(4,32,82,0.04)]">
        <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-2 sm:py-3 space-y-2 sm:space-y-3">
          {/* Fila superior: marca + selector de escuela + estado backend */}
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => navigate('admin')}
              className="flex items-center gap-2.5 text-left rounded-xl focus-visible:outline-offset-4"
            >
              <img
                src={logoMark}
                alt="Logotipo de Aula Foco"
                className="h-8 sm:h-9 w-auto object-contain shrink-0"
              />
              <div>
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight leading-none">
                  <span className="text-navy-900">Aula</span>{' '}
                  <span className="text-foco-600">Foco</span>
                </h1>
                <p className="hidden sm:block text-[11px] font-medium text-slate-600 mt-0.5 leading-tight">
                  Protocolo de Dos Llaves · Sin datos personales
                </p>
              </div>
            </button>

            <div className="flex items-center gap-2">
              {schools.length > 0 && (
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <span className="hidden sm:inline">Escuela:</span>
                  <select
                    aria-label="Seleccionar escuela activa"
                    value={schoolId}
                    onChange={(e) => setSchoolId(e.target.value)}
                    className="bg-slate-50 hover:bg-slate-100 border border-slate-200 text-navy-900 font-semibold text-xs rounded-lg px-2.5 py-1.5 max-w-[170px] sm:max-w-[220px] truncate"
                  >
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <button
                type="button"
                onClick={loadSchools}
                title={backendOnline ? 'Backend conectado. Clic para refrescar.' : 'Sin conexión con backend. Clic para reintentar.'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border transition-colors ${
                  backendOnline === true
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : backendOnline === false
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {backendOnline === false ? (
                  <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">
                  {backendOnline === true ? 'Servidor activo' : backendOnline === false ? 'Sin servidor' : 'Verificando'}
                </span>
              </button>
            </div>
          </div>

          {/* Navegación por rol */}
          <nav
            role="tablist"
            aria-label="Roles del portal Aula Foco"
            className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-100/90 p-1 rounded-xl border border-slate-200/80"
          >
            {TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`tab-${tab.key}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`panel-${tab.key}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => navigate(tab.key)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-all duration-150 ${
                    isActive
                      ? tab.activeClass
                      : 'text-slate-700 hover:text-navy-900 hover:bg-white/70'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full text-[10px] font-extrabold flex items-center justify-center shrink-0 tabular-nums ${
                      isActive ? 'bg-white/25 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                    aria-hidden="true"
                  >
                    {tab.step}
                  </span>
                  <Icon className="w-3.5 h-3.5 shrink-0 hidden min-[370px]:block" aria-hidden="true" />
                  <span className="sm:hidden truncate">{tab.shortLabel}</span>
                  <span className="hidden sm:inline truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Contenido principal */}
      <main
        id="contenido-principal"
        className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8"
      >
        <div
          id={`panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTab}`}
        >
          {activeTab === 'admin' && (
            <SchoolAdmin
              schoolId={schoolId}
              onSchoolCreated={handleSchoolCreated}
              onNavigate={navigate}
            />
          )}
          {activeTab === 'tutor' && <TutorView schoolId={schoolId} onNavigate={navigate} />}
          {activeTab === 'teacher' && <TeacherView schoolId={schoolId} onNavigate={navigate} />}
          {activeTab === 'simulator' && <StudentSimulator schoolId={schoolId} />}
        </div>
      </main>

      <footer className="border-t border-slate-200/90 bg-white/90 py-4 px-4">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <img src={logoMark} alt="" aria-hidden="true" className="h-4 w-auto object-contain" />
            <span className="font-semibold text-navy-900">Aula Foco</span>
            <span className="text-slate-400">·</span>
            <span>Licencia Apache-2.0</span>
          </div>
          <p className="text-center sm:text-right">
            Firmas locales ES256 · El servidor transporta mensajes, el teléfono decide · Sin perfil MDM invasivo
          </p>
        </div>
      </footer>
    </div>
  );
}

export default App;
