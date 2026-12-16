import { useEffect, useMemo, useState } from 'react';
import type { ObjectTypeDef, PropertyDef } from '@platform/contracts';
import { twin } from '../../twin/platform';
import { Icon, timeAgo, toneText } from './ui';

/**
 * Every object of a twin type in one table: a row per object, a column per
 * property, live. Sort by any column, filter, hide columns, export CSV.
 */

type Level = 'ok' | 'warn' | 'alarm';

function levelOf(p: PropertyDef, v: unknown): Level | undefined {
  const t = p.thresholds;
  if (!t || typeof v !== 'number') return undefined;
  const past = (x: number) => (t.direction === 'below' ? v <= x : v >= x);
  return past(t.alarm) ? 'alarm' : past(t.warn) ? 'warn' : 'ok';
}

export function fmt(p: PropertyDef | undefined, v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'number') {
    if (p?.type === 'timestamp') return new Date(v).toLocaleString();
    if (!Number.isFinite(v)) return String(v);
    return Number.isInteger(v) ? String(v) : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
  }
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.every((x) => typeof x === 'number') ? v.map((x) => (x as number).toFixed(1)).join(', ') : v.join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Card values first, then the rest in their order; vec3 and json last. */
function columnsOf(t: ObjectTypeDef): PropertyDef[] {
  const card = t.properties.filter((p) => p.cardOrder !== undefined).sort((a, b) => a.cardOrder! - b.cardOrder!);
  const rest = t.properties.filter((p) => p.cardOrder === undefined);
  const late = (p: PropertyDef) => (p.type === 'vec3' || p.type === 'json' ? 1 : 0);
  return [...card, ...rest.sort((a, b) => late(a) - late(b))];
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function DataTable({ type, setType, onShow }: { type: string; setType: (t: string) => void; onShow: (id: string) => void }) {
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 }>({ col: '__id', dir: 1 });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [pick, setPick] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => (setQ(''), setSort({ col: '__id', dir: 1 }), setHidden(new Set())), [type]);

  const def = twin.definition;
  const types = def.objectTypes.filter((t) => t.id !== 'alert' && twin.objects.count(t.id) > 0);
  const t = def.objectTypes.find((x) => x.id === type);
  const cols = useMemo(() => (t ? columnsOf(t) : []), [t]);
  const shownCols = cols.filter((p) => !hidden.has(p.id));

  const rows = useMemo(() => {
    const list = [...twin.objects.list(type)];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = words.length ? list.filter((o) => words.every((w) => `${o.id} ${cols.map((p) => fmt(p, o.props[p.id])).join(' ')}`.toLowerCase().includes(w))) : list;
    const key = (o: (typeof list)[number]) => (sort.col === '__id' ? o.id : sort.col === '__updated' ? o.updatedAt : o.props[sort.col]);
    return hit.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      if (x === y) return 0;
      if (x === undefined || x === null || x === '') return 1;
      if (y === undefined || y === null || y === '') return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, q, sort, cols, tick]);

  const head = (col: string, label: string, unit?: string) => (
    <th key={col} className="sticky top-0 z-[1] whitespace-nowrap border-b border-ink-700 bg-ink-850 px-2 py-1.5 text-left font-medium">
      <button onClick={() => setSort((s) => ({ col, dir: s.col === col ? (-s.dir as 1 | -1) : 1 }))} className="flex items-center gap-1 text-ink-300 hover:text-ink-100" aria-label={`Sort by ${label}`}>
        {label}
        {unit && <span className="text-ink-500">{unit}</span>}
        {sort.col === col && <span className="text-amber">{sort.dir === 1 ? '↑' : '↓'}</span>}
      </button>
    </th>
  );

  const exportCsv = () => {
    const lines = [['id', ...shownCols.map((p) => (p.unit ? `${p.label} (${p.unit})` : p.label)), 'updated'].map(csvCell).join(',')];
    for (const o of rows) lines.push([o.id, ...shownCols.map((p) => fmt(p, o.props[p.id])), new Date(o.updatedAt).toISOString()].map(csvCell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = `${type}-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const now = Date.now();
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-700/70 px-3 py-2 text-[12px]">
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Twin type" className="rounded-md border border-ink-700 bg-ink-900 px-2 py-1 text-ink-100">
          {types.map((x) => (
            <option key={x.id} value={x.id}>
              {x.plural || x.label} ({twin.objects.count(x.id)})
            </option>
          ))}
        </select>
        <label className="flex w-56 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900/70 px-2 py-1 focus-within:border-amber/60">
          <Icon name="search" className="h-3.5 w-3.5 text-ink-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter rows, e.g. DT-0 loading" aria-label="Filter rows" className="w-full bg-transparent text-ink-100 outline-none placeholder:text-ink-500" />
        </label>
        <span className="text-ink-400">
          {rows.length} of {twin.objects.count(type)} · {shownCols.length} of {cols.length} columns
        </span>
        <div className="relative ml-auto">
          <button onClick={() => setPick((x) => !x)} aria-expanded={pick} className="flex items-center gap-1 rounded-md border border-ink-700 px-2 py-1 text-ink-200 hover:bg-ink-700/60">
            <Icon name="layers" className="h-3.5 w-3.5" /> Columns
          </button>
          {pick && (
            <div className="absolute right-0 top-full z-10 mt-1 max-h-[340px] w-56 overflow-y-auto rounded-lg border border-ink-700 bg-ink-850 p-1.5 shadow-xl" role="group" aria-label="Columns">
              <div className="mb-1 flex gap-2 px-1 text-[11px]">
                <button className="text-amber hover:underline" onClick={() => setHidden(new Set())}>
                  All
                </button>
                <button className="text-amber hover:underline" onClick={() => setHidden(new Set(cols.filter((p) => p.cardOrder === undefined).map((p) => p.id)))}>
                  Card values only
                </button>
              </div>
              {cols.map((p) => (
                <label key={p.id} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-ink-700/50">
                  <input
                    type="checkbox"
                    checked={!hidden.has(p.id)}
                    onChange={() =>
                      setHidden((h) => {
                        const n = new Set(h);
                        if (n.has(p.id)) n.delete(p.id);
                        else n.add(p.id);
                        return n;
                      })
                    }
                  />
                  <span className="truncate">{p.label}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        <button onClick={exportCsv} className="flex items-center gap-1 rounded-md border border-ink-700 px-2 py-1 text-ink-200 hover:bg-ink-700/60">
          <Icon name="file" className="h-3.5 w-3.5" /> Export CSV
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {t ? (
          <table className="min-w-full border-separate border-spacing-0 text-[12px]" aria-label={`${t.plural || t.label} table`}>
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-[2] border-b border-r border-ink-700 bg-ink-850 px-2 py-1.5 text-left font-medium">
                  <button onClick={() => setSort((s) => ({ col: '__id', dir: s.col === '__id' ? (-s.dir as 1 | -1) : 1 }))} className="text-ink-300 hover:text-ink-100" aria-label="Sort by id">
                    Object {sort.col === '__id' && <span className="text-amber">{sort.dir === 1 ? '↑' : '↓'}</span>}
                  </button>
                </th>
                {shownCols.map((p) => head(p.id, p.label, p.unit))}
                {head('__updated', 'Updated')}
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className="group" onDoubleClick={() => onShow(o.id)} title="Double-click to show it in the twin">
                  <td className="sticky left-0 border-b border-r border-ink-800 bg-ink-900 px-2 py-1 font-medium text-ink-100 group-hover:bg-ink-800">
                    <button onClick={() => onShow(o.id)} className="hover:text-amber" aria-label={`Show ${o.id} in the twin`}>
                      {o.id}
                    </button>
                  </td>
                  {shownCols.map((p) => {
                    const v = o.props[p.id];
                    const lv = levelOf(p, v);
                    return (
                      <td key={p.id} className={`max-w-[220px] truncate whitespace-nowrap border-b border-ink-800 px-2 py-1 group-hover:bg-ink-800/60 ${typeof v === 'number' ? 'text-right font-mono tabular-nums' : ''} ${lv && lv !== 'ok' ? toneText[lv] : 'text-ink-200'}`}>
                        {fmt(p, v) || <span className="text-ink-600">—</span>}
                      </td>
                    );
                  })}
                  <td className="whitespace-nowrap border-b border-ink-800 px-2 py-1 text-ink-400 group-hover:bg-ink-800/60">{timeAgo(o.updatedAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="p-4 text-ink-400">Pick a twin type.</p>
        )}
      </div>
    </div>
  );
}
