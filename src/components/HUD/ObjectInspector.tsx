import { useEffect, useState } from 'react';
import { useTwinStore } from '../../store/useTwinStore';
import { telemetry, type EntityMetrics } from '../../data/mockTelemetryStream';
import { twinApi } from '../../scene/twinApi';
import { Icon } from './ui';

const KIND_ICON: Record<string, string> = { truck: 'truck', barge: 'port', stockpile: 'flame', machine: 'plant' };

/** Live telemetry card for the selected machine, truck, barge or stockpile. */
export function ObjectInspector() {
  const sel = useTwinStore((s) => s.selection);
  const select = useTwinStore((s) => s.select);
  const [data, setData] = useState<EntityMetrics | null>(null);
  const [history, setHistory] = useState<number[]>([]);

  useEffect(() => {
    if (!sel || sel.kind === 'camera') return;
    setHistory([]);
    const tick = () => {
      const m = telemetry.getEntityMetrics(sel.id);
      setData(m);
      const first = m?.metrics[0];
      if (first) setHistory((h) => [...h.slice(-39), parseFloat(first.value.replace(/,/g, '')) || 0]);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [sel]);

  if (!sel || sel.kind === 'camera' || !data) return null;
  const healthTone = data.health >= 85 ? 'text-ok' : data.health >= 70 ? 'text-warn' : 'text-alarm';
  const healthBar = data.health >= 85 ? 'bg-ok' : data.health >= 70 ? 'bg-warn' : 'bg-alarm';

  return (
    <div key={sel.id} className="panel pointer-events-auto w-[340px] rounded-xl rise">
      <div className="flex items-start gap-3 px-3.5 pt-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber/12 text-amber">
          <Icon name={KIND_ICON[sel.kind] ?? 'cube'} className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[10px] text-ink-400">
            {data.id} · {data.zone}
          </div>
          <div className="truncate text-[14px] font-semibold text-ink-100">{data.title}</div>
          <div className="truncate text-[11px] text-ink-300">{data.kind}</div>
        </div>
        <button onClick={() => select(null)} aria-label="Close inspector" className="text-ink-400 hover:text-ink-100">
          <Icon name="close" className="w-4 h-4" />
        </button>
      </div>
      <div className="mx-3.5 mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-ink-800/70 px-2.5 py-2">
          <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">Status</div>
          <div className="truncate text-[12px] text-ink-100">{data.status}</div>
        </div>
        <div className="rounded-lg bg-ink-800/70 px-2.5 py-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">Maint. health</span>
            <span className={`font-mono text-[12px] font-semibold ${healthTone}`}>{data.health}%</span>
          </div>
          <div className="mt-1.5 h-1 rounded-full bg-ink-700">
            <div className={`h-1 rounded-full ${healthBar}`} style={{ width: `${data.health}%` }} />
          </div>
        </div>
      </div>
      <Sparkline values={history} label={data.metrics[0]?.label ?? ''} unit={data.metrics[0]?.unit ?? ''} />
      <dl className="mx-3.5 mb-2 divide-y divide-ink-700/60">
        {data.metrics.map((m) => (
          <div key={m.label} className="flex items-center gap-3 py-[5px]">
            <dt className="flex-1 text-[11.5px] text-ink-300">{m.label}</dt>
            {m.bar !== undefined && (
              <span className="h-1 w-16 rounded-full bg-ink-700">
                <span
                  className={`block h-1 rounded-full ${m.level === 'alarm' ? 'bg-alarm' : m.level === 'warn' ? 'bg-warn' : 'bg-cctv'}`}
                  style={{ width: `${Math.min(100, Math.max(0, m.bar * 100))}%` }}
                />
              </span>
            )}
            <dd className={`w-[96px] text-right font-mono text-[12px] tabular ${m.level === 'alarm' ? 'text-alarm' : m.level === 'warn' ? 'text-warn' : 'text-ink-100'}`}>
              {m.value}
              {m.unit && <span className="ml-1 text-[10px] text-ink-400">{m.unit}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {data.latLon && (
        <div className="mx-3.5 mb-2 font-mono text-[10px] text-ink-400">
          GPS {data.latLon.lat.toFixed(6)}, {data.latLon.lon.toFixed(6)}
        </div>
      )}
      <div className="flex gap-1.5 border-t border-ink-700/60 px-3.5 py-2.5">
        <button
          onClick={() => twinApi.get()?.flyToEntity(sel.id)}
          className="flex items-center gap-1 rounded-md bg-ink-700 px-2.5 py-1.5 text-[11px] text-ink-100 hover:bg-ink-600"
        >
          <Icon name="target" className="w-3.5 h-3.5" /> {sel.kind === 'truck' ? 'Follow' : 'Focus'}
        </button>
        <span className="flex-1" />
        <span className="self-center font-mono text-[10px] text-ink-400">live · 2 Hz</span>
      </div>
    </div>
  );
}

function Sparkline({ values, label, unit }: { values: number[]; label: string; unit: string }) {
  if (values.length < 2) return <div className="h-[58px]" />;
  const w = 312;
  const h = 40;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / 39) * w},${h - ((v - min) / span) * (h - 4) - 2}`).join(' ');
  return (
    <div className="mx-3.5 mt-2.5">
      <div className="flex justify-between text-[9.5px] text-ink-400">
        <span className="uppercase tracking-[0.12em]">{label} · 20 s trend</span>
        <span className="font-mono">
          {min.toFixed(0)}–{max.toFixed(0)} {unit}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="mt-1 h-10 w-full" preserveAspectRatio="none" aria-hidden>
        <polyline points={pts} fill="none" stroke="#33d1ff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
