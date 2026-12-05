import type { ReactNode } from 'react';
import { Icon } from '@platform/ui';

export const ago = (t: number | null | undefined) => {
  if (!t) return 'never';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

export const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A sample value as one short line. */
export function sampleText(v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(Math.abs(v) < 10 ? 2 : 1);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'string') return v.length > 28 ? `${v.slice(0, 26)}…` : v;
  if (Array.isArray(v) && v.length <= 3 && v.every((x) => typeof x === 'number')) return `[${v.map((x) => (x as number).toFixed(1)).join(', ')}]`;
  const s = JSON.stringify(v);
  return s.length > 28 ? `${s.slice(0, 26)}…` : s;
}

const TONES = {
  ok: 'border-ok/30 bg-ok/10 text-ok',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  alarm: 'border-alarm/35 bg-alarm/10 text-alarm',
  info: 'border-cctv/30 bg-cctv/10 text-cctv',
  muted: 'border-ink-600 bg-ink-800/60 text-ink-300',
  amber: 'border-amber/35 bg-amber/10 text-amber',
} as const;
export type Tone = keyof typeof TONES;

export function Chip({ tone = 'muted', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`chip ${TONES[tone]}`} title={title}>
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: 'ok' | 'warn' | 'alarm' | 'off' }) {
  const c = tone === 'ok' ? 'bg-ok' : tone === 'warn' ? 'bg-warn' : tone === 'alarm' ? 'bg-alarm' : 'bg-ink-500';
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${c} ${tone === 'ok' ? 'shadow-[0_0_6px] shadow-ok/70' : ''}`} />;
}

export function Card({ title, icon, right, children, className = '' }: { title?: ReactNode; icon?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-ink-700/80 bg-ink-850/80 ${className}`}>
      {title && (
        <header className="flex items-center gap-2 border-b border-ink-700/70 px-3.5 py-2.5">
          {icon && <Icon name={icon} className="h-3.5 w-3.5 text-ink-300" />}
          <h3 className="text-[12px] font-semibold tracking-wide text-ink-100">{title}</h3>
          <div className="ml-auto flex items-center gap-2">{right}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export function Empty({ icon = 'cube', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <Icon name={icon} className="h-6 w-6 text-ink-500" />
      <div className="text-[13px] font-medium text-ink-200">{title}</div>
      {children && <div className="max-w-md text-[12px] leading-relaxed text-ink-400">{children}</div>}
    </div>
  );
}

export function Button({
  children,
  onClick,
  kind = 'ghost',
  icon,
  disabled,
  title,
  type = 'button',
}: {
  children?: ReactNode;
  onClick?: () => void;
  kind?: 'primary' | 'ghost' | 'danger' | 'outline';
  icon?: string;
  disabled?: boolean;
  title?: string;
  type?: 'button' | 'submit';
}) {
  const k = {
    primary: 'bg-amber text-ink-950 hover:bg-amber/90 font-semibold',
    ghost: 'text-ink-200 hover:bg-ink-700/70 hover:text-ink-100',
    outline: 'border border-ink-600 text-ink-200 hover:border-ink-500 hover:bg-ink-800',
    danger: 'border border-alarm/40 text-alarm hover:bg-alarm/10',
  }[kind];
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition disabled:cursor-not-allowed disabled:opacity-40 ${k}`}
    >
      {icon && <Icon name={icon} className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'warn' | 'alarm' }) {
  const c = tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : tone === 'alarm' ? 'text-alarm' : 'text-ink-100';
  return (
    <div className="rounded-lg border border-ink-700/70 bg-ink-900/60 px-3 py-2.5">
      <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{label}</div>
      <div className={`tabular mt-1 text-[20px] font-semibold leading-none ${c}`}>{value}</div>
      {sub && <div className="mt-1.5 text-[11px] text-ink-400">{sub}</div>}
    </div>
  );
}
