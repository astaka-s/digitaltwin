import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DAY,
  GROUPS,
  GROUP_COLOR,
  HOUR,
  HISTORY_DAYS,
  RANGE_MS,
  TYPE_BY_ID,
  VIOLATION_TYPES,
  filterEvents,
  useAnalytics,
  type Filters,
  type RangeId,
  type ViolationEvent,
  type ViolationGroup,
  type Zone,
} from '../../data/violationAnalytics';
import { telemetry } from '../../data/mockTelemetryStream';
import { CCTV } from '../../data/cctvConfig';
import { useTwinStore } from '../../store/useTwinStore';
import { twinApi } from '../../scene/twinApi';
import { heightAt } from '../../scene/terrain/heightfield';
import { Vector3 } from 'three';
import { BLUE_RAMP, GroupLegend, HourHeatmap, INK, RampLegend, RankedBars, STATUS, SiteHeatmap, StackedTrend, Swatch, useTip, type Bucket } from './charts';
import { Icon, timeAgo } from '../HUD/ui';
import { AlertHistoryBody, SyncChip } from './AlertHistoryPanel';

const ZONES: { id: Zone | 'all'; label: string }[] = [
  { id: 'all', label: 'All zones' },
  { id: 'pit', label: 'Open pit' },
  { id: 'haul', label: 'Haul road' },
  { id: 'plant', label: 'CPP' },
  { id: 'port', label: 'Barge port' },
];
const ZONE_LABEL: Record<Zone, string> = { pit: 'Open pit', haul: 'Haul road', plant: 'CPP', port: 'Barge port' };
const RANGES: { id: RangeId; label: string }[] = [
  { id: '24h', label: '24 h' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
];
const WITA = 8 * HOUR;
const CYCLE_TARGET = 29;

function useNow(ms = 5000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function Card({ title, sub, right, children, className = '' }: { title: string; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-w-0 flex-col rounded-xl border border-ink-700/70 bg-ink-900/80 p-4 ${className}`}>
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold text-ink-100">{title}</h2>
          {sub && <p className="mt-0.5 text-[11px] text-ink-400">{sub}</p>}
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-md px-2.5 py-1 text-[11.5px] transition ${value === o.id ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** KPI tile. `good` says which direction of the delta is good, so the status colour is honest. */
function Stat({
  label,
  value,
  unit,
  delta,
  good = 'down',
  note,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: number | null;
  good?: 'up' | 'down';
  note?: ReactNode;
}) {
  let deltaEl: ReactNode = null;
  if (delta != null && Number.isFinite(delta)) {
    const flat = Math.abs(delta) < 0.03;
    const better = good === 'down' ? delta < 0 : delta > 0;
    const color = flat ? INK.secondary : better ? STATUS.good : STATUS.critical;
    deltaEl = (
      <span className="flex items-center gap-1 font-mono text-[11px] tabular" style={{ color }}>
        {flat ? '–' : delta > 0 ? '▲' : '▼'} {Math.abs(Math.round(delta * 100))}%<span className="font-sans text-ink-400">vs prev.</span>
      </span>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-ink-700/70 bg-ink-900/80 px-4 py-3">
      <span className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{label}</span>
      <span className="flex items-baseline gap-1">
        <span className="font-mono text-[24px] font-semibold leading-none tabular text-ink-100">{value}</span>
        {unit && <span className="text-[11px] text-ink-400">{unit}</span>}
      </span>
      <span className="min-h-[16px] text-[11px] text-ink-400">{deltaEl ?? note}</span>
    </div>
  );
}

function fmtDay(ts: number) {
  return new Date(ts + WITA).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
function fmtHour(ts: number) {
  return `${String(new Date(ts + WITA).getUTCHours()).padStart(2, '0')}:00`;
}

function buildBuckets(events: ViolationEvent[], range: RangeId, now: number): Bucket[] {
  const step = range === '24h' ? HOUR : range === '7d' ? 6 * HOUR : DAY;
  // Align bucket edges to WITA hour / day boundaries.
  const align = (t: number) => Math.floor((t + WITA) / step) * step - WITA;
  const end = align(now) + step;
  const n = Math.round(RANGE_MS[range] / step);
  const start = end - n * step;
  const buckets: Bucket[] = Array.from({ length: n }, (_, i) => {
    const t = start + i * step;
    const label = step === HOUR ? fmtHour(t) : step === DAY ? fmtDay(t) : new Date(t + WITA).getUTCHours() === 0 ? fmtDay(t) : '';
    const sub = step === DAY ? fmtDay(t) : `${fmtDay(t)} ${fmtHour(t)}–${fmtHour(t + step)}`;
    return { label, sub, values: { traffic: 0, people: 0, equipment: 0, fire: 0 } };
  });
  for (const e of events) {
    const i = Math.floor((e.ts - start) / step);
    if (i >= 0 && i < n) buckets[i].values[TYPE_BY_ID[e.type].group]++;
  }
  return buckets;
}

function TrendTable({ buckets, groups }: { buckets: Bucket[]; groups: ViolationGroup[] }) {
  return (
    <div className="scroll-thin max-h-[262px] overflow-auto">
      <table className="w-full text-left text-[11px]">
        <thead className="sticky top-0 bg-ink-900 text-ink-400">
          <tr>
            <th className="py-1 pr-2 font-medium">Period</th>
            {groups.map((g) => (
              <th key={g} className="py-1 pr-2 text-right font-medium">
                {GROUPS.find((x) => x.id === g)!.label}
              </th>
            ))}
            <th className="py-1 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular text-ink-200">
          {buckets.map((b, i) => (
            <tr key={i} className="border-t border-ink-800">
              <td className="py-1 pr-2 font-sans text-ink-300">{b.sub}</td>
              {groups.map((g) => (
                <td key={g} className="py-1 pr-2 text-right">
                  {b.values[g]}
                </td>
              ))}
              <td className="py-1 text-right text-ink-100">{groups.reduce((a, g) => a + b.values[g], 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ZoneMatrix({ events }: { events: ViolationEvent[] }) {
  const { ref, show, hide, layer } = useTip();
  const zones: Zone[] = ['pit', 'haul', 'plant', 'port'];
  const m = zones.map((z) => GROUPS.map((g) => events.filter((e) => e.zone === z && TYPE_BY_ID[e.type].group === g.id).length));
  const max = Math.max(1, ...m.flat());
  const ramp = (t: number) => {
    const s = BLUE_RAMP;
    const x = Math.min(0.9999, t) * (s.length - 1);
    const i = Math.floor(x);
    const f = x - i;
    const a = [1, 3, 5].map((k) => parseInt(s[i].slice(k, k + 2), 16));
    const b = [1, 3, 5].map((k) => parseInt(s[i + 1].slice(k, k + 2), 16));
    return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
  };
  return (
    <div ref={ref} className="relative" onMouseLeave={hide}>
      <div className="grid grid-cols-[78px_repeat(4,minmax(0,1fr))] gap-[2px] text-[11px]">
        <span />
        {GROUPS.map((g) => (
          <span key={g.id} className="flex items-center gap-1 truncate px-1 pb-1 text-ink-400">
            <Swatch color={g.color} />
            {g.label.split(' ')[0]}
          </span>
        ))}
        {zones.map((z, zi) => (
          <div key={z} className="contents">
            <span className="flex items-center text-ink-300">{ZONE_LABEL[z]}</span>
            {m[zi].map((v, gi) => {
              const t = v / max;
              return (
                <span
                  key={gi}
                  className="grid h-9 place-items-center rounded-[3px] font-mono tabular"
                  style={{ background: ramp(t), color: t > 0.55 ? '#0b1118' : INK.primary }}
                  onMouseMove={(e) =>
                    show(
                      e,
                      <div>
                        <div className="font-medium">
                          {ZONE_LABEL[z]} · {GROUPS[gi].label}
                        </div>
                        <div className="text-ink-300">
                          <span className="font-mono text-ink-100">{v}</span> detections
                        </div>
                      </div>,
                    )
                  }
                >
                  {v}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-end">
        <RampLegend stops={BLUE_RAMP} lo="0" hi={String(max)} />
      </div>
      {layer}
    </div>
  );
}

/** Ritase: last cycle time per truck against the 25-min target (live from the fleet sim). */
function Ritase() {
  const { ref, show, hide, layer } = useTip();
  const [fleet, setFleet] = useState(() => telemetry.fleet.map((t) => ({ id: t.id, cycle: t.lastCycle, cycles: t.cycles })));
  useEffect(() => {
    const id = setInterval(() => setFleet(telemetry.fleet.map((t) => ({ id: t.id, cycle: t.lastCycle, cycles: t.cycles }))), 2000);
    return () => clearInterval(id);
  }, []);
  const lo = 20;
  const hi = Math.max(36, Math.ceil(Math.max(...fleet.map((f) => f.cycle)) + 1));
  const x = (v: number) => ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * 100;
  const behind = fleet.filter((f) => f.cycle > CYCLE_TARGET).length;
  return (
    <div ref={ref} className="relative" onMouseLeave={hide}>
      <div className="mb-2 flex items-center justify-between text-[11px] text-ink-400">
        <span>
          Total ritase today <span className="font-mono text-ink-100">{fleet.reduce((a, f) => a + f.cycles, 0)}</span>
        </span>
        <span className="flex items-center gap-1" style={{ color: behind ? STATUS.warning : STATUS.good }}>
          {behind ? '▲' : '✓'} <span>{behind ? `${behind} of ${fleet.length} slower than target` : 'All on target'}</span>
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {fleet.map((f) => {
          const over = f.cycle > CYCLE_TARGET;
          const a = x(Math.min(f.cycle, CYCLE_TARGET));
          const b = x(Math.max(f.cycle, CYCLE_TARGET));
          return (
            <div
              key={f.id}
              className="grid grid-cols-[48px_1fr_62px] items-center text-[11px]"
              onMouseMove={(e) =>
                show(
                  e,
                  <div>
                    <div className="font-medium">{f.id}</div>
                    <div className="text-ink-300">
                      Last cycle <span className="font-mono text-ink-100">{f.cycle.toFixed(1)} min</span> · target {CYCLE_TARGET} min
                    </div>
                    <div className="text-ink-300">
                      Ritase today <span className="font-mono text-ink-100">{f.cycles}</span>
                    </div>
                  </div>,
                )
              }
            >
              <span className="font-mono text-ink-300">{f.id}</span>
              <span className="relative h-3">
                <span className="absolute inset-y-[-3px] border-l border-dashed border-ink-300" style={{ left: `${x(CYCLE_TARGET)}%` }} />
                <span
                  className={`absolute inset-y-0 ${over ? 'rounded-r-[4px]' : 'rounded-l-[4px]'}`}
                  style={{ left: `${a}%`, width: `${Math.max(0.8, b - a)}%`, background: over ? STATUS.serious : GROUP_COLOR.traffic }}
                />
              </span>
              <span className="flex items-center justify-end gap-1 font-mono tabular text-ink-200">
                {over ? (
                  <span style={{ color: STATUS.serious }} aria-label="slower than target">
                    ▲
                  </span>
                ) : (
                  <span style={{ color: STATUS.good }} aria-label="on target">
                    ✓
                  </span>
                )}
                {f.cycle.toFixed(1)}m
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 grid grid-cols-[48px_1fr_62px] text-[10px] text-ink-500">
        <span />
        <span className="relative h-3">
          {[lo, 25, 30, 35]
            .filter((v) => v <= hi)
            .map((v) => (
              <span key={v} className="absolute -translate-x-1/2 font-mono" style={{ left: `${x(v)}%` }}>
                {v}
              </span>
            ))}
        </span>
        <span className="text-right">min</span>
      </div>
      <div className="mt-1.5 flex items-center gap-3 pl-[48px] text-[10px] text-ink-400">
        <span>Bars run from the dashed {CYCLE_TARGET}-min target to the last cycle.</span>
      </div>
      {layer}
    </div>
  );
}

function LiveList({ events, now }: { events: ViolationEvent[]; now: number }) {
  const setView = useTwinStore((s) => s.setView);
  const select = useTwinStore((s) => s.select);
  const rows = events.slice(-40).reverse().slice(0, 14);
  const open = (e: ViolationEvent) => {
    setView('twin');
    select({ id: e.cameraId, kind: 'camera' });
    requestAnimationFrame(() => twinApi.get()?.flyToPoint(new Vector3(e.x, heightAt(e.x, e.z), e.z), 90));
  };
  return (
    <ul className="scroll-thin flex max-h-[360px] flex-col overflow-y-auto">
      {rows.map((e) => {
        const t = TYPE_BY_ID[e.type];
        const sev = t.severity === 'critical' ? STATUS.critical : t.severity === 'warning' ? STATUS.warning : INK.secondary;
        return (
          <li key={e.id} className="group flex items-center gap-2.5 border-t border-ink-800 py-2 first:border-t-0">
            <Swatch color={GROUP_COLOR[t.group]} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[12px] text-ink-100">
                <span className="truncate">{t.short}</span>
                {e.live && <span className="rounded bg-cctv/15 px-1 text-[9.5px] font-semibold text-cctv">LIVE</span>}
              </div>
              <div className="truncate text-[10.5px] text-ink-400">
                {ZONE_LABEL[e.zone]} · {e.cameraId} · {Math.round(e.confidence * 100)}% conf.
                {e.live &&
                  (e.status === 'open' ? (
                    <span className="text-ink-200"> · Open</span>
                  ) : e.closedBy === 'auto' ? (
                    <span title={e.closeNote}> · Auto-cleared{e.closeNote ? `: ${e.closeNote}` : ''}</span>
                  ) : e.closedBy === 'operator' ? (
                    <span> · Acknowledged in {e.ackMinutes} min</span>
                  ) : null)}
              </div>
            </div>
            <span className="flex items-center gap-1 text-[10.5px]" style={{ color: sev }}>
              {t.severity === 'critical' ? '◆' : t.severity === 'warning' ? '▲' : '●'}
              <span className="capitalize">{t.severity}</span>
            </span>
            <span className="w-[52px] text-right font-mono text-[10.5px] tabular text-ink-400">{timeAgo(e.ts, now)}</span>
            <button
              onClick={() => open(e)}
              className="rounded-md p-1 text-ink-400 opacity-60 hover:bg-ink-800 hover:text-ink-100 group-hover:opacity-100"
              aria-label={`Open ${e.cameraId} in live twin`}
              title="Open camera in live twin"
            >
              <Icon name="cctv" className="h-3.5 w-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function AnalyticsDashboard() {
  const events = useAnalytics((s) => s.events);
  const liveCount = useAnalytics((s) => s.liveCount);
  const now = useNow();
  const [range, setRange] = useState<RangeId>('7d');
  const [zone, setZone] = useState<Zone | 'all'>('all');
  const [groups, setGroups] = useState<Set<ViolationGroup>>(() => new Set(GROUPS.map((g) => g.id)));
  const [pickedType, setPickedType] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const filters: Filters = { range, zone, groups };

  const cur = useMemo(() => filterEvents(events, filters, now), [events, range, zone, groups, now]);
  const prev = useMemo(() => filterEvents(events, filters, now, 1), [events, range, zone, groups, now]);
  const shown = pickedType ? cur.filter((e) => e.type === pickedType) : cur;
  const last30 = useMemo(() => filterEvents(events, { ...filters, range: '30d' }, now), [events, zone, groups, now]);
  const activeGroups = GROUPS.map((g) => g.id).filter((g) => groups.has(g));

  const buckets = useMemo(() => buildBuckets(shown, range, now), [shown, range, now]);
  const ranked = VIOLATION_TYPES.filter((t) => groups.has(t.group))
    .map((t) => ({ id: t.id, label: t.short, group: t.group, count: cur.filter((e) => e.type === t.id).length, prev: prev.filter((e) => e.type === t.id).length }))
    .sort((a, b) => b.count - a.count);

  const crit = cur.filter((e) => TYPE_BY_ID[e.type].severity === 'critical');
  const critPrev = prev.filter((e) => TYPE_BY_ID[e.type].severity === 'critical');
  const open = cur.filter((e) => e.status === 'open').length;
  const acked = cur.filter((e) => e.ackMinutes != null);
  const mtta = acked.length ? acked.reduce((a, e) => a + e.ackMinutes!, 0) / acked.length : 0;
  const ackedPrev = prev.filter((e) => e.ackMinutes != null);
  const mttaPrev = ackedPrev.length ? ackedPrev.reduce((a, e) => a + e.ackMinutes!, 0) / ackedPrev.length : 0;
  const ver = cur.filter((e) => e.status === 'verified').length;
  const fp = cur.filter((e) => e.status === 'false-positive').length;
  const precision = ver + fp ? ver / (ver + fp) : 0;
  const camCounts = new Map<string, number>();
  for (const e of cur) camCounts.set(e.cameraId, (camCounts.get(e.cameraId) ?? 0) + 1);
  const hot = [...camCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const hotCam = hot && CCTV.find((c) => c.id === hot[0]);
  const rel = (a: number, b: number) => (b ? (a - b) / b : null);
  const rangeLabel = RANGES.find((r) => r.id === range)!.label;

  const toggleGroup = (g: ViolationGroup) =>
    setGroups((s) => {
      const n = new Set(s);
      if (n.has(g) && n.size > 1) n.delete(g);
      else n.add(g);
      return n;
    });

  return (
    <div className="scroll-thin pointer-events-auto min-h-0 flex-1 overflow-y-auto pr-1">
      <div className="mx-auto flex max-w-[1680px] flex-col gap-3 pb-6">
        {/* Title + filters: one row above all charts */}
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-700/70 bg-ink-900/80 px-4 py-3">
          <div className="mr-auto min-w-0">
            <h1 className="flex items-center gap-2 text-[16px] font-semibold text-ink-100">
              AI visual analytics: detections & violations
              <span
                className="rounded-md border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warn"
                title="History before this session is synthetic demo data generated from a seeded model"
              >
                Simulated history
              </span>
            </h1>
            <p className="mt-0.5 text-[11.5px] text-ink-400">
              {CCTV.length} cameras · 11 detection classes · {HISTORY_DAYS} days of demo history + <span className="text-cctv">{liveCount} live</span> detections this
              session
            </p>
          </div>
          <Segmented label="Time range" value={range} options={RANGES} onChange={setRange} />
          <Segmented label="Zone" value={zone} options={ZONES} onChange={setZone} />
        </div>
        <div className="-mt-1 flex items-center gap-3 px-1">
          <span className="text-[10.5px] uppercase tracking-[0.12em] text-ink-500">Categories</span>
          <GroupLegend active={groups} onToggle={toggleGroup} />
          {pickedType && (
            <button
              onClick={() => setPickedType(null)}
              className="ml-auto flex items-center gap-1 rounded-md bg-ink-800 px-2 py-0.5 text-[11px] text-ink-200 hover:bg-ink-700"
            >
              Trend filtered to {TYPE_BY_ID[pickedType as keyof typeof TYPE_BY_ID].short}
              <Icon name="close" className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* KPI row */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label={`Detections · ${rangeLabel}`} value={cur.length.toLocaleString('en-US')} delta={rel(cur.length, prev.length)} />
          <Stat label="Critical" value={String(crit.length)} delta={rel(crit.length, critPrev.length)} />
          <Stat label="Open / unacknowledged" value={String(open)} note={open ? 'Awaiting control-room review' : 'Queue clear'} />
          <Stat label="Mean time to acknowledge" value={mtta.toFixed(1)} unit="min" delta={rel(mtta, mttaPrev)} />
          <Stat label="Model precision" value={(precision * 100).toFixed(1)} unit="%" note={`${fp} false positives of ${ver + fp} reviewed`} />
          <Stat label="Hotspot camera" value={hot ? hot[0] : '–'} note={hotCam ? `${hotCam.name} · ${hot![1]} detections` : undefined} />
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
          <Card
            className="xl:col-span-2"
            title="Detections over time"
            sub={`${range === '24h' ? 'Hourly' : range === '7d' ? '6-hour' : 'Daily'} buckets, stacked by category${pickedType ? ` · ${TYPE_BY_ID[pickedType as keyof typeof TYPE_BY_ID].short} only` : ''}`}
            right={
              <Segmented
                label="Display"
                value={table ? 'table' : 'chart'}
                options={[
                  { id: 'chart', label: 'Chart' },
                  { id: 'table', label: 'Table' },
                ]}
                onChange={(v) => setTable(v === 'table')}
              />
            }
          >
            {table ? <TrendTable buckets={buckets} groups={activeGroups} /> : <StackedTrend buckets={buckets} groups={activeGroups} height={262} />}
          </Card>
          <Card title="Violations by type" sub={`${rangeLabel} · change vs previous ${rangeLabel}. Click a row to filter the trend.`}>
            <RankedBars rows={ranked} picked={pickedType} onPick={(id) => setPickedType((p) => (p === id ? null : id))} />
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
          <Card
            className="xl:col-span-2"
            title="Where violations happen"
            sub={`Site plan density of ${shown.length.toLocaleString('en-US')} detections · ${rangeLabel}. Hover for the mix at a location.`}
            right={
              <div className="flex items-center gap-3 text-[10px] text-ink-400">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-cctv" /> CCTV mast
                </span>
                <span className="flex items-center gap-2">
                  Low
                  <span className="h-2 w-20 rounded-sm" style={{ background: 'linear-gradient(90deg, rgba(231,102,36,0.12), rgba(231,102,36,0.97))' }} />
                  High
                </span>
              </div>
            }
          >
            <SiteHeatmap events={shown} height={220} />
          </Card>
          <Card title="When violations happen" sub="Hour of day × weekday, last 30 days (WITA)">
            <HourHeatmap events={last30} />
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
          <Card title="Ritase & cycle time" sub="Live from the fleet: last haul cycle per truck">
            <Ritase />
          </Card>
          <Card title="Zone × category" sub={`${rangeLabel} · which area drives which risk`}>
            <ZoneMatrix events={cur} />
          </Card>
          <Card
            title="Latest detections"
            sub="Newest first. The camera icon opens the feed in the live twin."
            right={
              <span className="flex items-center gap-1.5 text-[11px] text-cctv">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cctv" />
                Streaming
              </span>
            }
          >
            <LiveList events={events.filter((e) => (zone === 'all' || e.zone === zone) && groups.has(TYPE_BY_ID[e.type].group))} now={now} />
          </Card>
        </div>

        <div id="alert-history">
          <Card title="Alert history" sub="Every alert raised by the twin, from every session, and how it closed. Stored in the database." right={<SyncChip />}>
            <AlertHistoryBody />
          </Card>
        </div>
      </div>
    </div>
  );
}
