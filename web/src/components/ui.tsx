import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import type { StatusPresentation } from '../status.ts';

/* ── Card ──────────────────────────────────────────────────────────────── */

export function Card({
  children,
  className = '',
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={`bg-white rounded-2xl border border-slate-200/90 shadow-[var(--shadow-card)] ${className}`}
    >
      {children}
    </section>
  );
}

export function CardHeader({
  icon,
  title,
  subtitle,
  action,
  iconBg = 'bg-navy-50 text-navy-800',
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  iconBg?: string;
}) {
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        {icon && (
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`} aria-hidden="true">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <h3 className="text-base font-bold text-navy-900 leading-snug">{title}</h3>
          {subtitle && <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* ── Button ────────────────────────────────────────────────────────────── */

export type ButtonVariant = 'navy' | 'accent' | 'success' | 'danger' | 'purple' | 'secondary' | 'outline' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  navy: 'bg-navy-900 hover:bg-navy-800 active:bg-navy-950 text-white shadow-sm',
  accent: 'bg-foco-600 hover:bg-foco-700 active:bg-foco-800 text-white shadow-sm',
  success: 'bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white shadow-sm',
  danger: 'bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white shadow-sm',
  purple: 'bg-purple-700 hover:bg-purple-800 active:bg-purple-900 text-white shadow-sm',
  secondary: 'bg-navy-50 hover:bg-navy-100 text-navy-900 border border-navy-200',
  outline: 'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 shadow-2xs',
  ghost: 'bg-transparent hover:bg-slate-100 text-slate-700',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs rounded-lg gap-1.5 min-h-8',
  md: 'px-4 py-2.5 text-sm rounded-xl gap-2 min-h-10',
  lg: 'px-5 py-3.5 text-sm sm:text-base rounded-xl gap-2 min-h-12',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  icon?: React.ReactNode;
}

export function Button({
  variant = 'navy',
  size = 'md',
  loading = false,
  fullWidth = false,
  icon,
  children,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-semibold transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none select-none ${
        BUTTON_VARIANTS[variant]
      } ${BUTTON_SIZES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" /> : icon ? <span className="shrink-0">{icon}</span> : null}
      <span>{children}</span>
    </button>
  );
}

/* ── Badge ─────────────────────────────────────────────────────────────── */

export type BadgeTone = 'navy' | 'accent' | 'success' | 'danger' | 'warning' | 'purple' | 'neutral';

const BADGE_TONES: Record<BadgeTone, string> = {
  navy: 'bg-navy-50 text-navy-900 border-navy-200',
  accent: 'bg-foco-50 text-foco-700 border-foco-200',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  danger: 'bg-rose-50 text-rose-800 border-rose-200',
  warning: 'bg-amber-50 text-amber-900 border-amber-300',
  purple: 'bg-purple-50 text-purple-800 border-purple-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function Badge({
  tone = 'neutral',
  children,
  icon,
  dot = false,
  pulse = false,
  className = '',
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  icon?: React.ReactNode;
  dot?: boolean;
  pulse?: boolean;
  className?: string;
}) {
  const dotColor: Record<BadgeTone, string> = {
    navy: 'bg-navy-700',
    accent: 'bg-foco-600',
    success: 'bg-emerald-600',
    danger: 'bg-rose-600',
    warning: 'bg-amber-600',
    purple: 'bg-purple-600',
    neutral: 'bg-slate-500',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${BADGE_TONES[tone]} ${className}`}
    >
      {dot && (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor[tone]} ${pulse ? 'animate-pulse' : ''}`}
          aria-hidden="true"
        />
      )}
      {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}

/* ── StatusBadge (Docente / Simulador) ─────────────────────────────────── */

export function StatusBadge({ status }: { status: StatusPresentation }) {
  const icon = (() => {
    switch (status.category) {
      case 'locked':
        return <Lock className="w-3.5 h-3.5" />;
      case 'platform_off':
        return <ShieldAlert className="w-3.5 h-3.5" />;
      case 'revoked':
        return <ShieldBan className="w-3.5 h-3.5" />;
      case 'offline':
        return <WifiOff className="w-3.5 h-3.5" />;
      case 'unenrolled':
        return <Smartphone className="w-3.5 h-3.5" />;
      case 'blocked_by_policy':
        return <AlertTriangle className="w-3.5 h-3.5" />;
      case 'free':
        return <ShieldCheck className="w-3.5 h-3.5" />;
    }
  })();

  return (
    <Badge
      tone={status.tone}
      icon={icon}
      className={status.category === 'locked' ? 'font-bold tracking-wide ring-1 ring-rose-300/80' : ''}
    >
      {status.label}
    </Badge>
  );
}

/* ── Form controls ─────────────────────────────────────────────────────── */

export function Label({
  htmlFor,
  children,
  required,
}: {
  htmlFor: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-700 mb-1.5">
      {children}
      {required && <span className="text-rose-600 ml-0.5" aria-hidden="true">*</span>}
    </label>
  );
}

export function FieldHint({ id, children, error }: { id?: string; children: React.ReactNode; error?: boolean }) {
  return (
    <p id={id} className={`text-xs mt-1 leading-snug ${error ? 'text-rose-700 font-medium' : 'text-slate-500'}`}>
      {children}
    </p>
  );
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { hasError = false, className = '', ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={hasError || undefined}
      className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white text-slate-900 placeholder:text-slate-400 transition-colors min-h-10 ${
        hasError
          ? 'border-rose-400 focus:border-rose-600 focus:ring-2 focus:ring-rose-200'
          : 'border-slate-300 hover:border-slate-400 focus:border-navy-700 focus:ring-2 focus:ring-navy-100'
      } disabled:bg-slate-100 disabled:text-slate-500 ${className}`}
      {...rest}
    />
  );
});

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { hasError = false, className = '', children, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={hasError || undefined}
      className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white text-slate-900 transition-colors min-h-10 ${
        hasError
          ? 'border-rose-400 focus:border-rose-600 focus:ring-2 focus:ring-rose-200'
          : 'border-slate-300 hover:border-slate-400 focus:border-navy-700 focus:ring-2 focus:ring-navy-100'
      } disabled:bg-slate-100 disabled:text-slate-500 ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
});

/* ── Alert ─────────────────────────────────────────────────────────────── */

export type AlertTone = 'success' | 'error' | 'warning' | 'info';

const ALERT_STYLES: Record<AlertTone, { wrap: string; icon: React.ReactNode; role: 'status' | 'alert' }> = {
  success: {
    wrap: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    icon: <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />,
    role: 'status',
  },
  error: {
    wrap: 'bg-rose-50 text-rose-900 border-rose-200',
    icon: <AlertCircle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />,
    role: 'alert',
  },
  warning: {
    wrap: 'bg-amber-50 text-amber-950 border-amber-300',
    icon: <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />,
    role: 'status',
  },
  info: {
    wrap: 'bg-navy-50 text-navy-900 border-navy-200',
    icon: <Info className="w-5 h-5 text-navy-700 shrink-0 mt-0.5" aria-hidden="true" />,
    role: 'status',
  },
};

export function Alert({
  tone,
  title,
  children,
  onDismiss,
  className = '',
}: {
  tone: AlertTone;
  title?: string;
  children: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const cfg = ALERT_STYLES[tone];
  return (
    <div
      role={cfg.role}
      aria-live={cfg.role === 'alert' ? 'assertive' : 'polite'}
      className={`flex items-start gap-3 p-3.5 rounded-xl border text-sm leading-relaxed animate-panel-in ${cfg.wrap} ${className}`}
    >
      {cfg.icon}
      <div className="flex-1 min-w-0">
        {title && <p className="font-bold text-sm leading-snug mb-0.5">{title}</p>}
        <div className="text-xs sm:text-sm">{children}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Cerrar mensaje"
          className="p-1 -m-1 rounded-lg hover:bg-black/5 text-current opacity-75 hover:opacity-100 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/* ── EmptyState ────────────────────────────────────────────────────────── */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-8 px-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70">
      <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-500 mb-3 shadow-2xs" aria-hidden="true">
        {icon}
      </div>
      <h4 className="text-sm font-bold text-slate-800">{title}</h4>
      <p className="text-xs text-slate-600 mt-1 max-w-sm leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ── Stepper ───────────────────────────────────────────────────────────── */

export interface StepItem {
  readonly label: string;
  readonly detail?: string;
  readonly status: 'done' | 'active' | 'pending';
}

export function Stepper({ steps, ariaLabel = 'Pasos sugeridos' }: { steps: readonly StepItem[]; ariaLabel?: string }) {
  return (
    <ol
      aria-label={ariaLabel}
      className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white border border-slate-200/90 rounded-2xl p-3 shadow-[var(--shadow-card)]"
    >
      {steps.map((step, idx) => {
        const isDone = step.status === 'done';
        const isActive = step.status === 'active';
        return (
          <li
            key={step.label}
            aria-current={isActive ? 'step' : undefined}
            className={`flex items-start gap-2.5 px-3 py-2 rounded-xl border transition-colors ${
              isDone
                ? 'bg-emerald-50/70 border-emerald-200'
                : isActive
                  ? 'bg-navy-50/80 border-navy-200'
                  : 'bg-slate-50/70 border-slate-200/70'
            }`}
          >
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 tabular-nums ${
                isDone
                  ? 'bg-emerald-700 text-white'
                  : isActive
                    ? 'bg-navy-900 text-white'
                    : 'bg-white border border-slate-300 text-slate-600'
              }`}
              aria-hidden="true"
            >
              {isDone ? <Check className="w-3.5 h-3.5" /> : idx + 1}
            </span>
            <div className="min-w-0">
              <p
                className={`text-xs font-bold leading-snug ${
                  isDone ? 'text-emerald-900' : isActive ? 'text-navy-900' : 'text-slate-700'
                }`}
              >
                {step.label}
              </p>
              {step.detail && <p className="text-[11px] text-slate-600 leading-snug mt-0.5">{step.detail}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ── CopyButton ────────────────────────────────────────────────────────── */

export function CopyButton({
  text,
  label = 'Copiar',
  copiedLabel = 'Copiado',
  size = 'sm',
  className = '',
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  size?: 'xs' | 'sm';
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        ta.remove();
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium transition-colors ${
        size === 'xs' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      } ${className}`}
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
      ) : (
        <Copy className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
      )}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}
