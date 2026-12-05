import { useEffect, useState } from 'react';
import { Vector3 } from 'three';
import { useTwinStore, type TwinAlert } from '../../store/useTwinStore';
import type { ObjectCard } from '@platform/sdk';
import { twin } from '../../twin/platform';
import { twinApi } from '../../scene/twinApi';
import { Icon, severityTone, timeAgo, toneBg, toneText } from './ui';

const KIND_ICON: Record<string, string> = { truck: 'truck', barge: 'port', stockpile: 'flame', machine: 'plant' };

/** Live telemetry card for the selected machine, truck, barge or stockpile. */
export function ObjectInspector() {
  const sel = useTwinStore((s) => s.selection);
  const select = useTwinStore((s) => s.select);
  const [data, setData] = useState<ObjectCard | null>(null);
  const [history, setHistory] = useState<number[]>([]);

  useEffect(() => {
    if (!sel || sel.kind === 'camera') return;
    setHistory([]);
    const tick = () => {
      // The card is described by the object's type definition (labels, units, thresholds) in the published ontology.
      const m = twin.describe(sel.id);
      setData(m);
      const first = m?.metrics[0];
      if (first) setHistory((h) => [...h.slice(-39), parseFloat(first.value.replace(/,/g, '')) || 0]);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [sel]);

  const alerts = useTwinStore((s) => s.alerts);
  if (!sel || sel.kind === 'camera' || !data) return null;
  const open = alerts.filter((a) => !a.acknowledged && (a.entityId === sel.id || (!a.entityId && near(sel.id, a.position))));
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
      {open.length > 0 && <EntityAlerts alerts={open} />}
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

const tmp = new Vector3();
/** A location-only alert counts toward an object when it was raised within ~45 m of it. */
function near(id: string, p: [number, number, number]) {
  if (!twinApi.get()?.entityPosition(id, tmp)) return false;
  return Math.hypot(tmp.x - p[0], tmp.z - p[2]) < 45;
}

const SEV_RANK = { critical: 2, warning: 1, info: 0 } as const;

/** Open (unacknowledged) alerts raised against the selected object: the reason it glows. */
function EntityAlerts({ alerts }: { alerts: TwinAlert[] }) {
  const ack = useTwinStore((s) => s.acknowledge);
  const select = useTwinStore((s) => s.select);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  const list = [...alerts].sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity] || b.ts - a.ts);
  const worst = severityTone(list[0].severity);
  return (
    <div className={`mx-3.5 mt-3 rounded-lg border ${worst === 'alarm' ? 'border-alarm/45 bg-alarm/[0.07]' : 'border-[#ff8a1f]/45 bg-[#ff8a1f]/[0.07]'}`}>
      <div className={`flex items-center gap-1.5 px-2.5 pt-2 text-[9.5px] font-semibold uppercase tracking-[0.12em] ${toneText[worst]}`}>
        <Icon name="bell" className="w-3.5 h-3.5" />
        {list.length === 1 ? 'Active alert' : `${list.length} active alerts`}
      </div>
      <ul className="divide-y divide-ink-700/50">
        {list.map((a) => {
          const tone = severityTone(a.severity);
          return (
            <li key={a.id} className="px-2.5 py-2">
              <div className="flex items-baseline gap-2">
                <span className={`h-2 w-2 shrink-0 translate-y-[1px] rounded-full ${toneBg[tone]} ${a.severity === 'critical' ? 'pulse-alarm' : ''}`} />
                <span className="flex-1 text-[12.5px] font-medium leading-snug text-ink-100">{a.title}</span>
                <span className="shrink-0 font-mono text-[10px] text-ink-400">{timeAgo(a.ts, now)}</span>
              </div>
              <p className="mt-0.5 pl-4 text-[11px] leading-snug text-ink-300">{a.detail}</p>
              <div className="mt-1 flex flex-wrap gap-x-2 pl-4 font-mono text-[10px] text-ink-400">
                <span className={toneText[tone]}>{a.severity.toUpperCase()}</span>
                <span>conf {(a.confidence * 100).toFixed(0)}%</span>
                <span className="truncate">{a.source}</span>
              </div>
              {a.autoClear && <div className="mt-0.5 pl-4 font-mono text-[10px] text-ink-400">Auto-clears when the condition ends</div>}
              <div className="mt-1.5 flex gap-1.5 pl-4">
                {a.cameraId && (
                  <button
                    onClick={() => select({ id: a.cameraId!, kind: 'camera' })}
                    className="flex items-center gap-1 rounded-md bg-ink-700 px-2 py-1 text-[11px] text-ink-100 hover:bg-ink-600"
                  >
                    <Icon name="cctv" className="w-3.5 h-3.5 text-cctv" /> View {a.cameraId}
                  </button>
                )}
                <button
                  onClick={() => ack(a.id)}
                  className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-ink-300 hover:bg-ink-700 hover:text-ink-100"
                >
                  <Icon name="check" className="w-3.5 h-3.5" /> Acknowledge
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
