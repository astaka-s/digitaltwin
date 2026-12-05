import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@platform/ui';
import { useStudio, useWorking, type Selection, type TabId } from '../state/studio';

interface Hit {
  kind: string;
  label: string;
  sub: string;
  icon: string;
  sel: Selection;
  tab: TabId;
}

/** ⌘K: find any object type, property, source, stream or KPI and jump to it. */
export function SearchPalette({ onClose }: { onClose: () => void }) {
  const def = useWorking();
  const select = useStudio((s) => s.select);
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const all = useMemo<Hit[]>(() => {
    const out: Hit[] = [];
    for (const t of def.objectTypes) {
      out.push({ kind: 'Object type', label: t.label, sub: t.id, icon: 'cube', sel: { kind: 'type', id: t.id }, tab: 'ontology' });
      for (const p of t.properties) out.push({ kind: 'Property', label: p.label, sub: `${t.label} · ${p.id}`, icon: 'layers', sel: { kind: 'property', type: t.id, id: p.id }, tab: 'ontology' });
    }
    for (const s of def.sources) {
      out.push({ kind: 'Source', label: s.label, sub: s.connector, icon: 'database', sel: { kind: 'source', id: s.id }, tab: 'sources' });
      for (const st of s.streams) out.push({ kind: 'Stream', label: st.label, sub: `${s.label} · ${st.id}`, icon: 'wave', sel: { kind: 'stream', source: s.id, id: st.id }, tab: 'sources' });
    }
    for (const k of def.kpis) out.push({ kind: 'KPI', label: k.label, sub: k.property, icon: 'gauge', sel: { kind: 'kpi', id: k.id }, tab: 'ontology' });
    return out;
  }, [def]);

  const hits = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all.filter((h) => h.kind === 'Object type' || h.kind === 'Source').slice(0, 12);
    return all.filter((h) => words.every((w) => `${h.label} ${h.sub} ${h.kind}`.toLowerCase().includes(w))).slice(0, 40);
  }, [q, all]);

  const go = (h: Hit) => {
    select(h.sel, h.tab);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/60 pt-[12vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Search" className="panel w-[560px] overflow-hidden rounded-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-ink-700 px-3.5">
          <Icon name="search" className="h-4 w-4 text-ink-400" />
          <input
            ref={input}
            value={q}
            onChange={(e) => (setQ(e.target.value), setI(0))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setI((x) => Math.min(x + 1, hits.length - 1)));
              if (e.key === 'ArrowUp') (e.preventDefault(), setI((x) => Math.max(x - 1, 0)));
              if (e.key === 'Enter' && hits[i]) go(hits[i]);
              if (e.key === 'Escape') onClose();
            }}
            placeholder="Search types, properties, sources, streams, KPIs"
            className="h-11 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-ink-500"
          />
          <kbd className="rounded border border-ink-600 px-1 text-[10px] text-ink-400">esc</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto py-1 scroll-thin">
          {hits.map((h, n) => (
            <li key={`${h.kind}-${h.sub}`}>
              <button
                onMouseEnter={() => setI(n)}
                onClick={() => go(h)}
                className={`flex w-full items-center gap-2.5 px-3.5 py-1.5 text-left ${n === i ? 'bg-ink-700/60' : ''}`}
              >
                <Icon name={h.icon} className="h-3.5 w-3.5 text-ink-400" />
                <span className="text-[12.5px]">{h.label}</span>
                <span className="truncate text-[11px] text-ink-400">{h.sub}</span>
                <span className="ml-auto shrink-0 text-[10.5px] text-ink-500">{h.kind}</span>
              </button>
            </li>
          ))}
          {!hits.length && <li className="px-3.5 py-4 text-[12px] text-ink-400">Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
