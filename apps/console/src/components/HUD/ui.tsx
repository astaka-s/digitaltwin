import { useState, type ReactNode } from 'react';

/** Shared HUD primitives and a small inline icon set (no icon-font dependency). */

const paths: Record<string, string> = {
  minus: 'M6 12h12',
  plus: 'M12 6v12M6 12h12',
  minimize: 'M6 17h12',
  restore: 'M6 7h12v10H6z',
  grip: 'M9 6v.01M15 6v.01M9 12v.01M15 12v.01M9 18v.01M15 18v.01',
  popout: 'M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  dock: 'M4 4h16v5H4zM12 20v-8M8.5 15.5 12 12l3.5 3.5',
  reset: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c2.5 2.4 3.8 5.4 3.8 9s-1.3 6.6-3.8 9m0-18C9.5 5.4 8.2 8.4 8.2 12s1.3 6.6 3.8 9M3.5 9h17M3.5 15h17',
  pit: 'M3 7h18l-2.5 3.5h-13L3 7Zm3 4.5h12L15.5 15h-7L6 11.5ZM9 16h6l-1.5 3h-3L9 16Z',
  road: 'M8 3 5 21M16 3l3 18M12 4v2.5M12 10.5v3M12 17.5V20',
  plant: 'M3 21V11l5 3V11l5 3V5h3v4h2V5h3v16H3Z',
  port: 'M3 15h18l-2.5 5h-13L3 15Zm4-3V6h6v6M13 9h4l2 3M10 3v3',
  cube: 'M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Zm0 0v18M4 7.5l8 4.5 8-4.5',
  xray: 'M4 4h16v16H4zM4 12h16M12 4v16M4 4l16 16M20 4 4 20',
  explode: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  thermal: 'M12 3a2.5 2.5 0 0 0-2.5 2.5v8.2a4.5 4.5 0 1 0 5 0V5.5A2.5 2.5 0 0 0 12 3Zm0 9v5',
  cctv: 'M3 8l12-4 2 6-12 4-2-6Zm12 2 4-1.5V14l-4-1.5M7 14l-1 6M3 20h6',
  play: 'M7 4v16l13-8L7 4Z',
  pause: 'M7 4h4v16H7zM13 4h4v16h-4z',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  close: 'M6 6l12 12M18 6 6 18',
  target: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z',
  check: 'M4 12.5 9.5 18 20 6',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2Zm4 4h4',
  chevron: 'M9 6l6 6-6 6',
  truck: 'M2 7h11v9H2zM13 10h4l3 3v3h-7M6 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 16l4-5',
  layers: 'M12 3 2 8l10 5 10-5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  flame: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 2 1.2 3 2.5 3-1-3 0-6 0-8Z',
  wave: 'M2 14c2.5-3 4.5-3 7 0s4.5 3 7 0 4.5-3 6 0M2 19c2.5-3 4.5-3 7 0s4.5 3 7 0 4.5-3 6 0',
  slope: 'M3 20 10 8l4 5 3-4 4 11H3Z',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  shrink: 'M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7',
};

export function Icon({ name, className = 'w-4 h-4' }: { name: keyof typeof paths | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={paths[name] ?? paths.cube} />
    </svg>
  );
}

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
