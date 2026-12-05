import { useEffect, useMemo, useState } from 'react';
import { GROUPS, GROUP_COLOR, HOUR, TYPE_BY_ID, VIOLATION_TYPES, filterEvents, useAnalytics, type Filters } from '../../data/violationAnalytics';
import { useTwinStore } from '../../store/useTwinStore';
import { CollapsiblePanel, Icon } from './ui';

const ALL: Filters = { range: '24h', zone: 'all', groups: new Set(GROUPS.map((g) => g.id)) };
const GOOD = '#0aac23';
const BAD = '#dc3c3d';

/** Headline AI-analytics KPIs for the twin's left rail (last 24 h). */
export function SafetyKpiPanel() {
  const events = useAnalytics((s) => s.events);
  const setView = useTwinStore((s) => s.setView);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const k = useMemo(() => {
    const cur = filterEvents(events, ALL, now);
    const prev = filterEvents(events, ALL, now, 1);
    const isCrit = (e: (typeof cur)[number]) => TYPE_BY_ID[e.type].severity === 'critical';
    const acked = cur.filter((e) => e.ackMinutes != null);
    const end = Math.floor(now / HOUR) * HOUR + HOUR;
    const hourly = Array.from({ length: 24 }, () => 0);
    for (const e of cur) {
      const i = 23 - Math.floor((end - 1 - e.ts) / HOUR);
      if (i >= 0 && i < 24) hourly[i]++;
    }
    const top = VIOLATION_TYPES.map((t) => ({ t, n: cur.filter((e) => e.type === t.id).length }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 3);
    return {
      total: cur.length,
      delta: prev.length ? (cur.length - prev.length) / prev.length : null,
      crit: cur.filter(isCrit).length,
      open: cur.filter((e) => e.status === 'open').length,
      mtta: acked.length ? acked.reduce((a, e) => a + e.ackMinutes!, 0) / acked.length : 0,
      hourly,
      top,
    };
  }, [events, now]);

  const maxH = Math.max(1, ...k.hourly);
  const maxTop = Math.max(1, k.top[0]?.n ?? 1);
  const up = k.delta != null && k.delta > 0.03;
  const down = k.delta != null && k.delta < -0.03;

  return (
    <CollapsiblePanel
      title="AI safety · 24 h"
      defaultOpen
      summary={`${k.total} detections · ${k.crit} critical`}
    >
      <div className="flex flex-col gap-2.5 px-3">
        <div className="grid grid-cols-2 gap-1.5">
          <Tile
            label="Detections"
            value={String(k.total)}
            foot={
              k.delta == null ? null : (
                <span className="font-mono" style={{ color: up ? BAD : down ? GOOD : undefined }}>
                  {up ? '▲' : down ? '▼' : '–'} {Math.abs(Math.round(k.delta * 100))}%
                  <span className="font-sans text-ink-400"> vs prev.</span>
                </span>
              )
            }
          />
          <Tile label="Critical" value={String(k.crit)} tone={k.crit ? 'text-alarm' : undefined} foot="People & fire risk" />
          <Tile label="Open" value={String(k.open)} tone={k.open ? 'text-warn' : undefined} foot={k.open ? 'Awaiting review' : 'Queue clear'} />
          <Tile label="Ack. time" value={k.mtta.toFixed(1)} unit="min" foot="Mean, 24 h" />
        </div>

        {/* Hourly detections, last 24 h: one series, so no legend; the label names it. */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[10px] text-ink-400">
            <span>Detections per hour</span>
            <span className="font-mono">peak {maxH}</span>
          </div>
          <div className="flex h-9 items-end gap-[2px]" role="img" aria-label={`Hourly detections, last 24 hours, peak ${maxH}`}>
            {k.hourly.map((v, i) => (
              <span
                key={i}
                title={`${24 - i}h ago: ${v}`}
                className="flex-1 rounded-t-[2px] bg-[#338ced]"
                style={{ height: `${Math.max(v ? 8 : 3, (v / maxH) * 100)}%`, opacity: v ? 1 : 0.3 }}
              />
            ))}
          </div>
          <div className="mt-0.5 flex justify-between text-[9px] text-ink-500">
            <span>−24 h</span>
            <span>now</span>
          </div>
        </div>

        <div>
          <div className="mb-1 text-[10px] text-ink-400">Top violations</div>
          <ul className="flex flex-col gap-1">
            {k.top.map(({ t, n }) => (
              <li key={t.id} className="grid grid-cols-[1fr_auto] items-center gap-x-2 text-[11px]">
                <span className="truncate text-ink-200">{t.short}</span>
                <span className="font-mono tabular text-ink-100">{n}</span>
                <span className="col-span-2 h-1 rounded-full bg-ink-800">
                  <span className="block h-full rounded-full" style={{ width: `${(n / maxTop) * 100}%`, background: GROUP_COLOR[t.group] }} />
                </span>
              </li>
            ))}
          </ul>
        </div>

        <button
          onClick={() => setView('analytics')}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-ink-600 py-1.5 text-[11px] text-ink-200 hover:border-cctv/60 hover:text-ink-100"
        >
          <Icon name="cctv" className="h-3.5 w-3.5" />
          Open AI analytics
        </button>
      </div>
    </CollapsiblePanel>
  );
}

function Tile({ label, value, unit, tone, foot }: { label: string; value: string; unit?: string; tone?: string; foot?: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-ink-800/70 px-2 py-1.5">
      <div className="text-[9.5px] uppercase tracking-[0.1em] text-ink-400">{label}</div>
      <div className="flex items-baseline gap-1">
        <span className={`font-mono text-[17px] font-semibold tabular ${tone ?? 'text-ink-100'}`}>{value}</span>
        {unit && <span className="text-[10px] text-ink-400">{unit}</span>}
      </div>
      {foot && <div className="truncate text-[9.5px] text-ink-400">{foot}</div>}
    </div>
  );
}
