import { useState, type ReactNode } from 'react';

/** Shared HUD primitives and a small inline icon set (no icon-font dependency). */


import { Icon } from '@platform/ui';

export { Icon };

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-300">{children}</h3>
      {right}
    </div>
  );
}

/** Left-rail panel with a header that toggles the body; `summary` shows while collapsed. */
export function CollapsiblePanel({
  title,
  summary,
  right,
  defaultOpen = false,
  children,
}: {
  title: string;
  summary?: ReactNode;
  right?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`panel rounded-xl ${open ? 'pb-2' : ''}`}>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="group flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:ring-1 focus-visible:ring-cctv/60"
        >
          <Icon name="chevron" className={`h-3 w-3 shrink-0 text-ink-400 transition-transform group-hover:text-ink-100 ${open ? 'rotate-90' : ''}`} />
          <h3 className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-300 group-hover:text-ink-100">{title}</h3>
          {!open && summary && <span className="ml-auto truncate text-[10.5px] text-ink-400">{summary}</span>}
        </button>
        {right}
      </div>
      {open && children}
    </section>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="font-mono text-[9px] leading-none px-1 py-[3px] rounded border border-ink-600 text-ink-400 bg-ink-900">{children}</kbd>;
}

export const toneText = { ok: 'text-ok', warn: 'text-warn', alarm: 'text-alarm', info: 'text-cctv' } as const;
export const toneBg = { ok: 'bg-ok', warn: 'bg-warn', alarm: 'bg-alarm', info: 'bg-cctv' } as const;

export function severityTone(s: string): keyof typeof toneText {
  return s === 'critical' ? 'alarm' : s === 'warning' ? 'warn' : 'info';
}

export function timeAgo(ts: number, now: number) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}
