import { Icon } from '@platform/ui';
import { feedsOf, typesOfStream, usesOf } from '../lib/model';
import { useStudio, useWorking, type TabId } from '../state/studio';

/**
 * The thread through every tab: for whatever is selected, where its data comes
 * from and where it ends up. Each step opens the tab that owns it.
 */
interface Step {
  layer: string;
  label: string;
  tab: TabId;
  onClick?: () => void;
  empty?: boolean;
}

export function FlowStrip() {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const select = useStudio((s) => s.select);
  const setTab = useStudio((s) => s.setTab);

  let steps: Step[] = [];
  if (!sel) {
    steps = [
      { layer: 'Sources', label: `${def.sources.length} connected`, tab: 'sources' },
      { layer: 'Pipelines', label: `${def.mappings.length} mappings`, tab: 'pipelines' },
      { layer: 'Ontology', label: `${def.objectTypes.length} object types`, tab: 'ontology' },
      { layer: 'Apps', label: 'Console · cards, 3D, KPIs, alerts', tab: 'overview' },
    ];
  } else if (sel.kind === 'type' || sel.kind === 'property') {
    const typeId = sel.kind === 'type' ? sel.id : sel.type;
    const t = def.objectTypes.find((x) => x.id === typeId);
    const prop = sel.kind === 'property' ? sel.id : undefined;
    const feeds = feedsOf(def, typeId, prop);
    const srcs = [...new Set(feeds.map((f) => f.mapping.source))];
    const streams = [...new Set(feeds.map((f) => f.mapping.stream))];
    const uses = t ? usesOf(def, t, prop) : [];
    const p = prop ? t?.properties.find((x) => x.id === prop) : undefined;
    steps = [
      {
        layer: 'Source',
        label: srcs.length ? srcs.map((s) => def.sources.find((x) => x.id === s)?.label ?? s).join(', ') : p?.derive ? 'calculated' : 'not fed yet',
        tab: 'sources',
        empty: !srcs.length && !p?.derive,
        onClick: srcs[0] ? () => select({ kind: 'source', id: srcs[0] }, 'sources') : undefined,
      },
      {
        layer: 'Stream',
        label: streams.length ? (streams.length > 2 ? `${streams.slice(0, 2).join(', ')} +${streams.length - 2}` : streams.join(', ')) : p?.derive ? `fn ${p.derive}` : '—',
        tab: 'sources',
        empty: !streams.length && !p?.derive,
        onClick: feeds[0] ? () => select({ kind: 'stream', source: feeds[0].mapping.source, id: feeds[0].mapping.stream }, 'sources') : undefined,
      },
      {
        layer: 'Mapping',
        label: prop && feeds[0] ? `${feeds[0].from}${feeds[0].transform ? ` (${feeds[0].transform})` : ''}` : feeds.length ? `${feeds.length} mapping${feeds.length > 1 ? 's' : ''}` : '—',
        tab: 'pipelines',
        empty: !feeds.length,
      },
      { layer: 'Object type', label: t?.label ?? typeId, tab: 'ontology', onClick: () => select({ kind: 'type', id: typeId }, 'ontology') },
      ...(p ? [{ layer: 'Property', label: p.label, tab: 'ontology' as TabId }] : []),
      { layer: 'Used in', label: uses.length ? uses.map((u) => u.where).join(' · ') : 'nothing yet', tab: 'overview', empty: !uses.length },
    ];
  } else if (sel.kind === 'source' || sel.kind === 'stream') {
    const srcId = sel.kind === 'source' ? sel.id : sel.source;
    const src = def.sources.find((s) => s.id === srcId);
    const ms = def.mappings.filter((m) => m.source === srcId && (sel.kind === 'source' || m.stream === sel.id));
    const types = sel.kind === 'stream' ? typesOfStream(def, srcId, sel.id) : [...new Set(ms.map((m) => m.objectType))];
    steps = [
      { layer: 'Source', label: src?.label ?? srcId, tab: 'sources', onClick: () => select({ kind: 'source', id: srcId }, 'sources') },
      ...(sel.kind === 'stream' ? [{ layer: 'Stream', label: sel.id, tab: 'sources' as TabId }] : []),
      { layer: 'Mapping', label: ms.length ? `${ms.length} mapping${ms.length > 1 ? 's' : ''}` : 'not mapped', tab: 'pipelines', empty: !ms.length },
      {
        layer: 'Object types',
        label: types.length ? types.map((t) => def.objectTypes.find((x) => x.id === t)?.label ?? t).join(', ') : '—',
        tab: 'ontology',
        empty: !types.length,
        onClick: types[0] ? () => select({ kind: 'type', id: types[0] }, 'ontology') : undefined,
      },
      { layer: 'Used in', label: 'Console', tab: 'overview' },
    ];
  } else if (sel.kind === 'pipeline') {
    const m = def.mappings.find((x) => x.id === sel.id);
    if (m) {
      const steps2 = [m.filter ? 'filter' : '', m.computed?.length ? `${m.computed.length} calculated` : '', m.checks?.length ? `${m.checks.length} checks` : ''].filter(Boolean);
      steps = [
        { layer: 'Source', label: def.sources.find((s) => s.id === m.source)?.label ?? m.source, tab: 'sources', onClick: () => select({ kind: 'source', id: m.source }, 'sources') },
        { layer: 'Stream', label: m.stream, tab: 'sources', onClick: () => select({ kind: 'stream', source: m.source, id: m.stream }, 'sources') },
        { layer: 'Pipeline', label: [`${m.fields.length} fields`, ...steps2].join(' · '), tab: 'pipelines' },
        { layer: 'Object type', label: def.objectTypes.find((t) => t.id === m.objectType)?.label ?? m.objectType, tab: 'ontology', onClick: () => select({ kind: 'type', id: m.objectType }, 'ontology') },
      ];
    }
  } else if (sel.kind === 'kpi') {
    const k = def.kpis.find((x) => x.id === sel.id);
    steps = [
      { layer: 'Object', label: k?.objectId ?? '—', tab: 'ontology', onClick: () => select({ kind: 'type', id: 'site' }, 'ontology') },
      { layer: 'Property', label: k?.property ?? '—', tab: 'ontology', onClick: k ? () => select({ kind: 'property', type: 'site', id: k.property }, 'ontology') : undefined },
      { layer: 'KPI', label: k?.label ?? sel.id, tab: 'ontology' },
      { layer: 'Used in', label: 'Console top bar', tab: 'overview' },
    ];
  }

  return (
    <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-ink-700/70 bg-ink-900/70 px-4 text-[11.5px] scroll-thin" aria-label="Data flow of the selection">
      <span className="mr-1 shrink-0 text-[10px] uppercase tracking-[0.14em] text-ink-400">Flow</span>
      {steps.map((s, i) => (
        <span key={i} className="flex shrink-0 items-center gap-1">
          {i > 0 && <Icon name="arrow" className="h-3 w-3 text-ink-500" />}
          <button
            onClick={s.onClick ?? (() => setTab(s.tab))}
            className={`flex items-center gap-1.5 rounded-md border px-2 py-0.5 transition hover:border-ink-500 ${
              s.empty ? 'border-dashed border-ink-600 text-ink-400' : 'border-ink-700 bg-ink-800/70 text-ink-100'
            }`}
          >
            <span className="text-[10px] text-ink-400">{s.layer}</span>
            <span className="max-w-[260px] truncate">{s.label}</span>
          </button>
        </span>
      ))}
      {sel && (
        <button onClick={() => select(null)} className="ml-auto shrink-0 rounded px-1.5 text-ink-400 hover:text-ink-100" title="Clear selection">
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
