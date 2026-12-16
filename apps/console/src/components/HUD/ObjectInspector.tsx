import { useEffect, useState } from 'react';
import { Vector3 } from 'three';
import { useTwinStore, type TwinAlert } from '../../store/useTwinStore';
import type { ObjectCard } from '@platform/sdk';
import { twin } from '../../twin/platform';
import { twinApi } from '../../scene/twinApi';
import { ErpActions, ErpRequestStatus, WorkOrders } from './Erp';
import { useRenamed } from './EditObject';
import { Icon, severityTone, timeAgo, toneBg, toneText } from './ui';
import { Trend } from './Trend';

const KIND_ICON: Record<string, string> = { vehicle: 'truck', barge: 'port', stockpile: 'flame', machine: 'plant' };

/** Live telemetry card for the selected machine, truck, barge or stockpile. */
export function ObjectInspector() {
  const sel = useTwinStore((s) => s.selection);
  const select = useTwinStore((s) => s.select);
  const setEditing = useTwinStore((s) => s.setEditing);
  const openContext = useTwinStore((s) => s.openContext);
  useRenamed();
  const [data, setData] = useState<ObjectCard | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [trace, setTrace] = useState<string | null>(null);

  useEffect(() => {
    if (!sel || sel.kind === 'camera') return;
    setHistory([]);
    setTrace(null);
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
      <div
        className="flex items-start gap-3 px-3.5 pt-3"
        onContextMenu={(e) => {
          e.preventDefault();
          openContext({ x: e.clientX, y: e.clientY, target: sel });
        }}
      >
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
        {twin.tree.pathOf(sel.id) && (
          <button onClick={() => useTwinStore.getState().setBrowsing(twin.tree.pathOf(sel.id))} aria-label="Browse data" title="Browse this object's data as folders" className="text-ink-400 hover:text-ink-100">
            <Icon name="folder" className="w-4 h-4" />
          </button>
        )}
        <button onClick={() => setEditing(sel.id)} aria-label="Edit properties" title="Edit name, ID, area, place and other properties" className="text-ink-400 hover:text-ink-100">
          <Icon name="edit" className="w-4 h-4" />
        </button>
        <button onClick={() => select(null)} aria-label="Close inspector" className="text-ink-400 hover:text-ink-100">
          <Icon name="close" className="w-4 h-4" />
        </button>
      </div>
      {open.length > 0 && <EntityAlerts alerts={open} />}
      {(data.status || data.hasHealth) && (
      <div className={`mx-3.5 mt-3 grid gap-2 ${data.status && data.hasHealth ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {data.status && (
        <div className="rounded-lg bg-ink-800/70 px-2.5 py-2">
          <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">Status</div>
          <div className={`truncate text-[12px] ${data.statusLevel === 'alarm' ? 'text-alarm' : data.statusLevel === 'warn' ? 'text-warn' : 'text-ink-100'}`}>{data.status}</div>
        </div>
        )}
        {data.hasHealth && (
        <div className="rounded-lg bg-ink-800/70 px-2.5 py-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">Maint. health</span>
            <span className={`font-mono text-[12px] font-semibold ${healthTone}`}>{data.health}%</span>
          </div>
          <div className="mt-1.5 h-1 rounded-full bg-ink-700">
            <div className={`h-1 rounded-full ${healthBar}`} style={{ width: `${data.health}%` }} />
          </div>
        </div>
        )}
      </div>
      )}
      <Sparkline values={history} label={data.metrics[0]?.label ?? ''} unit={data.metrics[0]?.unit ?? ''} />
      <dl className="mx-3.5 mb-2 divide-y divide-ink-700/60">
        {data.metrics.map((m) => (
          <div key={m.label}>
            <button
              onClick={() => setTrace((t) => (t === m.id ? null : m.id))}
              title="Where does this number come from?"
              aria-expanded={trace === m.id}
              className="group flex w-full items-center gap-3 py-[5px] text-left"
            >
              <dt className="flex flex-1 items-center gap-1 text-[11.5px] text-ink-300 group-hover:text-ink-100">
                {m.label}
                <Icon name="flow" className={`h-3 w-3 transition ${trace === m.id ? 'text-cctv' : 'text-ink-500 opacity-0 group-hover:opacity-100'}`} />
              </dt>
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
            </button>
            {trace === m.id && <LineageDrawer objectId={sel.id} prop={m.id} />}
          </div>
        ))}
      </dl>
      <WorkOrders objectId={sel.id} />
      <ErpActions objectId={sel.id} />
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
          <Icon name="target" className="w-3.5 h-3.5" /> {sel.kind === 'vehicle' ? 'Follow' : 'Focus'}
        </button>
        <span className="flex-1" />
        <span className="self-center font-mono text-[10px] text-ink-400">live · 2 Hz</span>
      </div>
    </div>
  );
}

const OWNER: Record<string, string> = { sensor: 'a sensor', platform: 'the platform', erp: 'the ERP', person: 'people (forms, actions)', derived: 'a calculation', static: 'set once' };

/** Where a number on the card comes from: source, stream, field or calculation, checks and live health. */
function LineageDrawer({ objectId, prop }: { objectId: string; prop: string }) {
  const l = twin.lineage(objectId, prop);
  if (!l) return null;
  const p = l.property;
  return (
    <div className="mb-1.5 rounded-lg border border-cctv/25 bg-cctv/[0.05] px-2.5 py-2 text-[11px] leading-snug text-ink-300">
      <Trend objectId={objectId} prop={prop} type={l.type} label={p.label} unit={p.unit} thresholds={p.thresholds} scale={p.displayScale} />
      <div className="mb-1 flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-cctv">
        <Icon name="flow" className="h-3 w-3" /> Where this comes from
      </div>
      {l.derived ? (
        <p>
          Calculated from other values by <span className="font-mono text-ink-100">{l.derived}</span>.
        </p>
      ) : l.feeds.length === 0 ? (
        <p>No source feeds this value yet.</p>
      ) : (
        l.feeds.map((f) => {
          const st = f.source.status;
          const tone = !st ? 'bg-ink-500' : st.state === 'ok' ? 'bg-ok' : st.state === 'degraded' ? 'bg-warn' : 'bg-alarm';
          const failed = f.checks.reduce((n, c) => n + c.failed, 0);
          return (
            <div key={f.mappingId} className="mb-1 last:mb-0">
              <div className="flex items-center gap-1.5 text-ink-100">
                <span className={`h-1.5 w-1.5 rounded-full ${tone}`} />
                {f.source.label}
                <span className="text-ink-500">›</span>
                <span className="truncate font-mono text-[10.5px] text-ink-300">{f.stream.id}</span>
              </div>
              <div className="pl-3">
                {f.expr ? (
                  <>
                    calculated: <span className="font-mono text-ink-100">{f.expr}</span>
                  </>
                ) : (
                  <>
                    field <span className="font-mono text-ink-100">{f.from}</span>
                  </>
                )}
                {f.transforms.length > 0 && <> · {f.transforms.join(', ')}</>}
                {f.ifEmpty && <> · only when empty</>}
              </div>
              {f.filter && (
                <div className="pl-3">
                  only records where <span className="font-mono text-ink-100">{f.filter}</span>
                </div>
              )}
              {f.checks.length > 0 && (
                <div className={`pl-3 ${failed ? 'text-warn' : ''}`}>
                  {f.checks.length} check{f.checks.length > 1 ? 's' : ''}
                  {failed ? ` · ${failed.toLocaleString()} failed since publish` : ' · all passing'}
                </div>
              )}
              {st && (
                <div className="pl-3 font-mono text-[10px] text-ink-400">
                  {st.state} · {st.rate.toLocaleString()} rec/s{st.lastSeen ? ` · last ${Math.max(0, Math.round((Date.now() - st.lastSeen) / 1000))} s ago` : ''}
                </div>
              )}
            </div>
          );
        })
      )}
      <div className="mt-1.5 flex items-center gap-2 border-t border-ink-700/50 pt-1.5 text-[10.5px]">
        <span>Owned by {OWNER[p.systemOfRecord ?? 'sensor']}</span>
        {p.thresholds && (
          <span>
            · warn {p.thresholds.direction === 'below' ? '<' : '>'} {p.thresholds.warn}, alarm {p.thresholds.direction === 'below' ? '<' : '>'} {p.thresholds.alarm}
          </span>
        )}
        <a href={`./studio/#ontology/${l.type}/${p.id}`} target="_blank" rel="noreferrer" className="ml-auto text-cctv hover:underline">
          Open in Studio
        </a>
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
              <ErpRequestStatus objectId={a.id} />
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
              <ErpActions objectId={a.id} compact />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
