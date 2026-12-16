import { useEffect, useState } from 'react';
import type { ObjectRecord } from '@platform/contracts';
import { Panel } from './Panel';
import { Icon } from './ui';
import { isVehicle, twin } from '../../twin/platform';
import { twinApi } from '../../scene/twinApi';
import { useTwinStore } from '../../store/useTwinStore';

/**
 * Drivers and operators from the in-cab monitoring system: who drives what,
 * fatigue, unsafe events today and what the cab camera sees now. Sorted so the
 * ones needing attention come first; a row flies to the vehicle.
 */

const STATE_TONE: Record<string, string> = { sleeping: 'text-alarm', drowsy: 'text-warn', distracted: 'text-warn', phone: 'text-warn', smoking: 'text-warn', 'no-seatbelt': 'text-warn', 'camera-blocked': 'text-ink-300' };

interface Row {
  op: ObjectRecord;
  vehicle?: ObjectRecord;
  state: string;
  stateLabel: string;
  alerts: number;
  score: number;
}

function rows(): Row[] {
  const alerts = twin.list('alert').filter((a) => a.props.status === 'open' && String(a.props.kind).startsWith('rule:'));
  const stateLabel = (v?: ObjectRecord) => {
    const t = v && twin.registry.objectType(v.type)?.properties.find((p) => p.id === 'driverState');
    return t?.enum?.find((e) => e.value === v!.props.driverState)?.label ?? String(v?.props.driverState ?? '');
  };
  return twin
    .list('operator')
    .map((op) => {
      const vehicle = twin.get(String(op.props.vehicleId ?? ''));
      const state = String(vehicle?.props.driverState ?? '');
      const n = alerts.filter((a) => a.props.entityId === op.id || (vehicle && a.props.entityId === vehicle.id)).length;
      const fatigue = Number(op.props.fatigueScore) || 0;
      // Open alerts first, then what the camera sees now, then fatigue.
      const score = n * 1000 + (state === 'sleeping' ? 500 : STATE_TONE[state] === 'text-warn' ? 200 : 0) + fatigue;
      return { op, vehicle, state, stateLabel: stateLabel(vehicle), alerts: n, score };
    })
    .sort((a, b) => b.score - a.score);
}

export function DriversPanel() {
  const [list, setList] = useState<Row[]>(rows);
  const [all, setAll] = useState(false);
  const select = useTwinStore((s) => s.select);
  useEffect(() => {
    const t = setInterval(() => setList(rows()), 1000);
    return () => clearInterval(t);
  }, []);

  if (!list.length)
    return (
      <Panel id="drivers" summary="not connected">
        <p className="px-3.5 pb-3 text-[11.5px] leading-relaxed text-ink-400">
          No in-cab monitoring yet. Add it in the Studio: <span className="text-ink-200">Sources › Add a system › Driver behaviour monitoring</span>.
        </p>
      </Panel>
    );

  const rest = list.filter((r) => r.op.props.fatigueLevel === 'rest').length;
  const events = list.reduce((n, r) => n + (Number(r.op.props.eventsToday) || 0), 0);
  const attention = list.filter((r) => r.alerts || r.op.props.fatigueLevel !== 'fit' || STATE_TONE[r.state]);
  const shown = all ? list : attention.slice(0, 12);
  const fly = (r: Row) => {
    if (!r.vehicle) return;
    select({ id: r.vehicle.id, kind: isVehicle(r.vehicle.id) ? 'vehicle' : 'machine' });
    twinApi.get()?.flyToEntity(r.vehicle.id);
  };

  return (
    <Panel id="drivers" summary={`${list.length} on shift · ${rest} need rest`}>
      <div className="grid grid-cols-3 gap-1.5 px-3 pb-2">
        {[
          ['On shift', list.length, ''],
          ['Need a rest', rest, rest ? 'text-alarm' : ''],
          ['Events today', events, ''],
        ].map(([l, v, c]) => (
          <div key={String(l)} className="rounded-md bg-ink-800/70 px-2 py-1.5">
            <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">{l}</div>
            <div className={`tabular font-mono text-[14px] ${c}`}>{v}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1 px-3 pb-1 text-[10.5px]">
        <button onClick={() => setAll(false)} className={`rounded px-1.5 py-0.5 ${!all ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}>
          Needs attention ({attention.length})
        </button>
        <button onClick={() => setAll(true)} className={`rounded px-1.5 py-0.5 ${all ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}>
          All ({list.length})
        </button>
      </div>
      <ul className="max-h-[320px] overflow-y-auto px-1.5 pb-2 scroll-thin" aria-label="Drivers">
        {shown.map((r) => {
          const f = Number(r.op.props.fatigueScore) || 0;
          return (
            <li key={r.op.id}>
              <button onClick={() => fly(r)} className="group w-full rounded-md px-2 py-1.5 text-left hover:bg-ink-700/60" title={`Fly to ${r.vehicle?.id ?? 'vehicle'}`}>
                <div className="flex items-center gap-2 text-[12px]">
                  {r.alerts > 0 && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-alarm" aria-label={`${r.alerts} open alert(s)`} />}
                  <span className="min-w-0 flex-1 truncate text-ink-100">{String(r.op.props.name ?? r.op.id)}</span>
                  <span className="font-mono text-[10.5px] text-ink-400">{String(r.op.props.vehicleId ?? '')}</span>
                  <Icon name="target" className="h-3 w-3 text-ink-500 opacity-0 group-hover:opacity-100" />
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[10.5px]">
                  <span className={`w-[118px] truncate ${STATE_TONE[r.state] ?? 'text-ok'}`}>{r.stateLabel || '—'}</span>
                  <span className="h-1 flex-1 rounded-full bg-ink-700" title={`Fatigue ${f}`}>
                    <span className={`block h-1 rounded-full ${f >= 75 ? 'bg-alarm' : f >= 60 ? 'bg-warn' : 'bg-ok'}`} style={{ width: `${Math.min(100, f)}%` }} />
                  </span>
                  <span className="tabular w-6 text-right font-mono text-ink-300">{f}</span>
                  <span className="tabular w-[52px] text-right text-ink-400">{Number(r.op.props.eventsToday) || 0} ev</span>
                </div>
              </button>
            </li>
          );
        })}
        {!shown.length && <li className="px-2 py-2 text-[11.5px] text-ok">Every driver is fit and attentive.</li>}
      </ul>
    </Panel>
  );
}
