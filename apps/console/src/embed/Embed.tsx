import { useEffect, useRef, useState } from 'react';
import { formatValue, levelOf } from '@platform/runtime';
import type { ObjectCard } from '@platform/sdk';
import { twin } from '../twin/platform';
import { Icon } from '../components/HUD/ui';

/**
 * Embeddable views for other apps, intranets and dashboards:
 *   ?embed=card&id=HT-01                         one object's live card
 *   ?embed=kpis                                  the site KPIs
 *   ?embed=table&type=haul-truck&fields=a,b,c    a live table of one type
 * They run the runtime without the 3D scene and tell the parent page their
 * height (postMessage "twin-embed-size") so the iframe can fit them.
 */
const q = new URLSearchParams(location.search);

function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    // No 3D loop here: advance the runtime on a timer.
    let last = performance.now();
    const step = setInterval(() => {
      const now = performance.now();
      twin.tick(Math.min(0.5, (now - last) / 1000));
      last = now;
    }, 100);
    const ui = setInterval(() => set((n) => n + 1), ms);
    return () => (clearInterval(step), clearInterval(ui));
  }, [ms]);
}

export default function Embed() {
  useTick();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => parent.postMessage({ type: 'twin-embed-size', height: Math.ceil(el.getBoundingClientRect().height) }, '*'));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const kind = q.get('embed');
  return (
    <div ref={box} className="p-2 text-ink-100">
      {kind === 'card' ? <CardView id={q.get('id') ?? ''} /> : kind === 'kpis' ? <KpiView /> : kind === 'table' ? <TableView type={q.get('type') ?? ''} fields={q.get('fields')?.split(',').filter(Boolean)} /> : <Note text="Unknown embed. Use embed=card, kpis or table." />}
      <a href="./" target="_blank" rel="noreferrer" className="mt-1.5 flex items-center justify-end gap-1 text-[10px] text-ink-400 hover:text-ink-200">
        OculusMining Vision <Icon name="external" className="h-3 w-3" />
      </a>
    </div>
  );
}

const Note = ({ text }: { text: string }) => <div className="panel rounded-xl px-4 py-6 text-center text-[12px] text-ink-300">{text}</div>;
const tone = (l?: string) => (l === 'alarm' ? 'text-alarm' : l === 'warn' ? 'text-warn' : 'text-ink-100');

function CardView({ id }: { id: string }) {
  const c: ObjectCard | null = twin.describe(id);
  if (!c) return <Note text={`No object "${id}" (yet).`} />;
  return (
    <div className="panel rounded-xl">
      <div className="border-b border-ink-700/60 px-3.5 py-2.5">
        <div className="font-mono text-[10px] text-ink-400">
          {c.id} · {c.zone}
        </div>
        <div className="text-[14px] font-semibold">{c.title}</div>
        <div className="text-[11px] text-ink-300">{c.status}</div>
      </div>
      <dl className="divide-y divide-ink-700/60 px-3.5">
        {c.metrics.map((m) => (
          <div key={m.id} className="flex items-center py-[5px]">
            <dt className="flex-1 text-[11.5px] text-ink-300">{m.label}</dt>
            <dd className={`font-mono text-[12px] tabular ${tone(m.level)}`}>
              {m.value}
              {m.unit && <span className="ml-1 text-[10px] text-ink-400">{m.unit}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function KpiView() {
  const ks = twin.definition.kpis;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
      {ks.map((k) => {
        const v = twin.read(k.objectId, k.property);
        const plan = typeof k.plan === 'string' ? twin.read(k.objectId, k.plan) : k.plan;
        return (
          <div key={k.id} className="panel rounded-lg px-3 py-2">
            <div className="text-[10px] uppercase tracking-[0.12em] text-ink-400">{k.label}</div>
            <div className="mt-0.5 font-mono text-[17px] tabular">
              {typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: k.decimals ?? 0 }) : String(v ?? '—')}
              {k.unit && <span className="ml-1 text-[11px] text-ink-400">{k.unit}</span>}
            </div>
            {typeof plan === 'number' && <div className="text-[10.5px] text-ink-400">plan {plan.toLocaleString()}</div>}
          </div>
        );
      })}
    </div>
  );
}

function TableView({ type, fields }: { type: string; fields?: string[] }) {
  const t = twin.registry.objectType(type);
  if (!t) return <Note text={`No twin type "${type}".`} />;
  const cols = (fields?.length ? fields.map((f) => t.properties.find((p) => p.id === f)).filter((p) => !!p) : t.properties.filter((p) => p.cardOrder !== undefined).sort((a, b) => a.cardOrder! - b.cardOrder!).slice(0, 6));
  const rows = twin.list(type);
  return (
    <div className="panel overflow-x-auto rounded-xl">
      <div className="border-b border-ink-700/60 px-3 py-2 text-[12px] font-semibold">
        {t.plural} <span className="font-normal text-ink-400">· {rows.length}</span>
      </div>
      <table className="w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-[0.1em] text-ink-400">
            <th className="px-3 py-1.5 font-medium">Id</th>
            {cols.map((p) => (
              <th key={p.id} className="px-2 py-1.5 text-right font-medium">
                {p.label}
                {p.unit ? ` (${p.unit})` : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id} className="border-t border-ink-800">
              <td className="px-3 py-1 font-mono">{o.id}</td>
              {cols.map((p) => {
                const v = twin.read(o.id, p.id);
                return (
                  <td key={p.id} className={`px-2 py-1 text-right font-mono tabular ${tone(levelOf(o, p, v, twin.functions, twin.ctx))}`}>
                    {formatValue(p, v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
