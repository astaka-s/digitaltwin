import { useEffect, useMemo, useState } from 'react';
import type { PropertyDef } from '@platform/contracts';
import { twin } from '../../twin/platform';

/**
 * A value's recent history, from the historian: one line, its limits as
 * dashed reference lines, and the value under the pointer. Shown when a twin
 * type is connected to the Historian in the Studio.
 */

const W = 300;
const H = 92;
const PAD = { l: 34, r: 8, t: 8, b: 16 };
const WINDOWS = [
  { id: '15m', label: '15 min', ms: 15 * 60_000 },
  { id: '1h', label: '1 h', ms: 3_600_000 },
  { id: 'all', label: 'All', ms: Infinity },
] as const;

const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmt = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : (Math.round(v * 10) / 10).toLocaleString());

export function Trend({ objectId, prop, type, label, unit, thresholds, scale = 1 }: { objectId: string; prop: string; type: string; label: string; unit?: string; thresholds?: PropertyDef['thresholds']; scale?: number }) {
  const [win, setWin] = useState<(typeof WINDOWS)[number]['id']>('15m');
  const [tick, setTick] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  const kept = twin.historian.keeps(type, prop);
  const ms = WINDOWS.find((w) => w.id === win)!.ms;
  const s = useMemo(() => (kept ? twin.historian.series(objectId, prop, Number.isFinite(ms) ? Date.now() - ms : 0) : { t: [], v: [] }), [kept, objectId, prop, ms, tick]);

  if (!kept)
    return (
      <p className="mb-1.5 border-b border-ink-700/50 pb-1.5 text-[10.5px] text-ink-400">
        No history kept for this value. In the Studio, connect this twin type to the <span className="text-ink-200">Historian</span> on the canvas to see its trend here.
      </p>
    );

  const v = s.v.map((x) => x * scale);
  const t0 = s.t[0] ?? Date.now();
  const t1 = Math.max(s.t[s.t.length - 1] ?? t0, t0 + 1000);
  let lo = Math.min(...v);
  let hi = Math.max(...v);
  // Limits close to the values are shown with them; far-away ones would flatten the line.
  const span = Math.max(hi - lo, Math.abs(hi) * 0.1, 1);
  const refs = thresholds ? [thresholds.warn * scale, thresholds.alarm * scale] : [];
  for (const r of refs) if (r >= lo - span && r <= hi + span) (lo = Math.min(lo, r)), (hi = Math.max(hi, r));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) (lo = 0), (hi = 1);
  if (hi - lo < 1e-9) (lo -= 1), (hi += 1);
  const padV = (hi - lo) * 0.08;
  lo -= padV;
  hi += padV;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (val: number) => PAD.t + (1 - (val - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = v.map((val, i) => `${i ? 'L' : 'M'}${x(s.t[i]).toFixed(1)},${y(val).toFixed(1)}`).join('');
  const h = hover !== null && v.length ? Math.min(hover, v.length - 1) : null;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!v.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const tt = t0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < s.t.length; i++) if (Math.abs(s.t[i] - tt) < Math.abs(s.t[best] - tt)) best = i;
    setHover(best);
  };

  return (
    <div className="mb-2 border-b border-ink-700/50 pb-2">
      <div className="mb-1 flex items-center gap-1.5">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-cctv">History · {label}</span>
        <span className="ml-auto flex gap-0.5" role="group" aria-label="Time range">
          {WINDOWS.map((w) => (
            <button key={w.id} onClick={() => setWin(w.id)} aria-pressed={win === w.id} className={`rounded px-1.5 py-px text-[10px] ${win === w.id ? 'bg-ink-600 text-ink-100' : 'text-ink-400 hover:bg-ink-700'}`}>
              {w.label}
            </button>
          ))}
        </span>
      </div>
      {v.length < 2 ? (
        <p className="py-3 text-[10.5px] text-ink-400">Collecting: the trend shows once there are two values{v.length ? ` (now ${fmt(v[0])}${unit ? ` ${unit}` : ''})` : ''}.</p>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`${label} over time, ${v.length} values from ${fmtTime(t0)} to ${fmtTime(t1)}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            {/* Recessive axes: min and max on the left, start and end below. */}
            <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="#2a3340" />
            <text x={PAD.l - 4} y={y(hi - padV) + 3} textAnchor="end" className="fill-ink-400 text-[8.5px]">{fmt(hi - padV)}</text>
            <text x={PAD.l - 4} y={y(lo + padV) + 3} textAnchor="end" className="fill-ink-400 text-[8.5px]">{fmt(lo + padV)}</text>
            <text x={PAD.l} y={H - 4} className="fill-ink-400 text-[8.5px]">{fmtTime(t0)}</text>
            <text x={W - PAD.r} y={H - 4} textAnchor="end" className="fill-ink-400 text-[8.5px]">{fmtTime(t1)}</text>
            {thresholds &&
              (['warn', 'alarm'] as const).map((k) => {
                const val = thresholds[k] * scale;
                if (val < lo || val > hi) return null;
                return (
                  <g key={k}>
                    <line x1={PAD.l} x2={W - PAD.r} y1={y(val)} y2={y(val)} stroke={k === 'alarm' ? '#e5484d' : '#f0b429'} strokeOpacity={0.55} strokeDasharray="3 3" />
                    <text x={W - PAD.r} y={y(val) - 2} textAnchor="end" className="fill-ink-400 text-[8px]">{k === 'alarm' ? 'alarm' : 'warn'}</text>
                  </g>
                );
              })}
            <path d={path} fill="none" stroke="#2dd4bf" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {h !== null && (
              <>
                <line x1={x(s.t[h])} x2={x(s.t[h])} y1={PAD.t} y2={H - PAD.b} stroke="#8b93a1" strokeOpacity={0.6} />
                <circle cx={x(s.t[h])} cy={y(v[h])} r={4} fill="#2dd4bf" stroke="#0b1017" strokeWidth={2} />
              </>
            )}
          </svg>
          {h !== null && (
            <div className="pointer-events-none absolute top-0 rounded bg-ink-900/95 px-1.5 py-0.5 font-mono text-[10px] text-ink-100 shadow" style={{ left: `${Math.min(70, (x(s.t[h]) / W) * 100)}%` }}>
              {fmt(v[h])}
              {unit ? ` ${unit}` : ''} · {new Date(s.t[h]).toLocaleTimeString()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
