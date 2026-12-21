import React, { useState } from 'react';
import { ChevronDown, ChevronUp, FileKey2 } from 'lucide-react';
import { decodeJws, jwsTypeLabel } from '../jws.ts';
import { Badge, CopyButton } from './ui.tsx';

export function TokenInspector({
  token,
  title = 'Último token JWS firmado',
  defaultOpen = false,
}: {
  token: string;
  title?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const decoded = decodeJws(token);
  const typLabel = jwsTypeLabel(decoded?.header.typ);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[var(--shadow-card)] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50/70">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex items-center gap-2 text-left text-xs font-bold text-navy-900 hover:text-navy-700 min-w-0"
        >
          <FileKey2 className="w-4 h-4 text-navy-700 shrink-0" aria-hidden="true" />
          <span className="truncate">{title}</span>
          <Badge tone="navy" className="hidden sm:inline-flex">
            {typLabel}
          </Badge>
          {open ? (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          )}
        </button>
        <CopyButton text={token} label="Copiar JWS" />
      </div>

      {open && (
        <div className="p-4 border-t border-slate-200 space-y-3 animate-panel-in">
          {decoded && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Contenido decodificado (solo inspección)
              </p>
              <pre className="text-xs font-mono bg-slate-900 text-slate-100 p-3 rounded-xl overflow-x-auto leading-relaxed">
                {JSON.stringify({ header: decoded.header, payload: decoded.payload }, null, 2)}
              </pre>
            </div>
          )}
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Token compacto JWS (ES256)
            </p>
            <p className="font-mono text-xs text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200 break-all select-all">
              {token}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
