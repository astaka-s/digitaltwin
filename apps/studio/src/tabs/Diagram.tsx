import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, Controls, getViewportForBounds, Handle, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useUpdateNodeInternals, type Edge, type Node, type NodeProps, type OnConnectEnd, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toPng } from 'html-to-image';
import type { PropertyKind } from '@platform/contracts';
import { KIND_LABELS } from '@platform/runtime';
import { Icon, useTheme } from '@platform/ui';
import { impactOf, newKind, newRelation, newValue, remove, type EditResult, type Target } from '../lib/modelEdit';
import { isLive, useStudio, useWorking } from '../state/studio';
import { buildSchema, cardHeight, CARD_HEAD, CARD_W, DEFAULT_LAYERS, FOOT_H, LAYER_LABEL, LAYERS, layoutSchema, neighbours, ROW_H, SECTION_H, searchSchema, type Layer, type SchemaCard, type SchemaHit, type SchemaRow } from '../lib/schema';

/**
 * Atlas › Diagram: every twin type as a table card (attributes, telemetry,
 * calculated), with the relations between them, the kits and their parts,
 * and the shared property sets. Search finds a type or a property and takes
 * you to it; clicking lights up what it connects to; double-click opens its
 * asset page. Editing: drag a text value's dot onto another kind to make a
 * relation; the panel of a selected kind or value adds, links and removes
 * (listing what goes with it first). Every edit goes into the draft.
 */

const POS_KEY = 'studio.diagram.positions';
const OPEN_KEY = 'studio.diagram.expanded';
type Section = PropertyKind | 'slot' | 'kpi' | 'rule' | 'stream';
const SECTION_TITLE: Record<Section, string> = { ...KIND_LABELS, slot: 'Parts', kpi: 'KPIs', rule: 'Rules', stream: 'Streams' };
const EDGE_COLOR: Record<Layer, string> = { relations: '#8b93a1', kits: '#c98a2b', calc: '#7c9cff', kpis: '#d4b44a', rules: '#e0705a', sources: '#4fa3a5', inherits: '#566070' };
const DASH: Partial<Record<Layer, string>> = { kits: '6 4', calc: '3 3', sources: '8 3', inherits: '2 4' };
const CARD_ICON: Record<string, string> = { kit: 'layers', interface: 'copy', kpis: 'gauge', rules: 'bell', source: 'database' };
const CARD_KIND: Record<string, string> = { type: 'Twin type', kit: 'Kit', interface: 'Shared properties', kpis: 'KPIs', rules: 'Alert rules', source: 'Source' };
/** A value as a short text for a row. */
const short = (v: unknown, unit?: string) => {
  if (v === undefined || v === null || v === '') return undefined;
  const t = typeof v === 'number' ? (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : String(Math.round(v * 100) / 100)) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : Array.isArray(v) ? `[${v.length}]` : typeof v === 'object' ? '{…}' : String(v);
  return `${t.length > 14 ? `${t.slice(0, 13)}…` : t}${unit && typeof v === 'number' ? ` ${unit}` : ''}`;
};
const LIT = '#2dd4bf';
/** The areas the page opens on: the whole model at once is too small to read. */
const FIRST_VIEW = ['Vehicles', 'Devices'];

interface Focus {
  card: string;
  row?: string;
}

interface DiagramCtx {
  focus: Focus | null;
  lit: Set<string> | null;
  matches: Map<string, Set<string>> | null;
  live: boolean;
  samples: Record<string, Record<string, unknown> | undefined>;
  values: boolean;
  counts: Record<string, number>;
  pick: (f: Focus) => void;
  open: (card: string, row?: string) => void;
  toggle: (card: string) => void;
}
const Ctx = createContext<DiagramCtx>(null as unknown as DiagramCtx);

const load = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

// ───────────────────────── nodes ─────────────────────────

type CardNode = Node<{ card: SchemaCard }, 'card'>;
type AreaNode = Node<{ area: string; w: number; h: number }, 'area'>;

const AreaBox = memo(function AreaBox({ data }: NodeProps<AreaNode>) {
  return (
    <div className="rounded-xl border border-dashed border-ink-700/80 bg-ink-900/30" style={{ width: data.w, height: data.h }}>
      <div className="px-4 pt-2 text-[10.5px] font-medium uppercase tracking-[0.14em] text-ink-400">{data.area}</div>
    </div>
  );
});

function RowLine({ card, r }: { card: SchemaCard; r: SchemaRow }) {
  const { focus, matches, live, samples, values, pick, open } = useContext(Ctx);
  const sel = focus?.card === card.id && focus.row === r.key;
  const hit = matches?.get(card.id)?.has(r.key);
  // A text value that does not link yet can be dragged onto another kind to make a relation.
  const linkable = card.kind === 'type' && (r.kind === 'attribute' || r.kind === 'telemetry') && r.type === 'string' && !r.ref && !r.identifier && r.key !== 'name';
  const sample = card.kind === 'type' ? samples[card.ref] : undefined;
  const fed = r.kind === 'telemetry' && live ? sample?.[r.key] !== undefined : undefined;
  const value = values && live && sample && r.kind !== 'id' ? (r.kind === 'calculated' ? short((sample.__calc as Record<string, unknown> | undefined)?.[r.key], r.unit) : short(sample[r.key], r.unit)) : undefined;
  const tip = [
    r.kind === 'slot' ? `Part: ${r.type}${r.required ? ' (required)' : ''}` : r.kind === 'kpi' || r.kind === 'rule' || r.kind === 'stream' ? `${SECTION_TITLE[r.kind].replace(/s$/, '')}: ${r.detail ?? ''}${r.unit ? ` · ${r.unit}` : ''}` : `${r.kind === 'id' ? 'Object id' : SECTION_TITLE[r.kind]} · ${r.type ?? ''}${r.unit ? ` · ${r.unit}` : ''}`,
    r.inputs?.length ? `Worked out from ${r.inputs.join(', ')}` : '',
    value !== undefined ? `Now (${String(sample?.__id ?? '')}): ${value}` : '',
    r.identifier && r.kind !== 'id' ? 'Identifier: finds the object by this value' : '',
    r.required && r.kind === 'attribute' ? 'Required' : '',
    r.fedBy?.length ? `Fed by ${r.fedBy.join(', ')}` : r.kind === 'telemetry' ? 'No source feeds it yet' : '',
    fed !== undefined ? (fed ? 'Arriving (on a sample object of this type)' : 'Not on the sample object of this type') : '',
    r.fn ? `Worked out by ${r.fn}` : '',
    r.ref ? 'Holds the id of the object it relates to' : '',
    r.kind === 'slot' && r.unit ? r.unit : '',
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <div
      className={`nodrag group relative flex cursor-pointer items-center gap-1.5 pl-3 ${linkable ? 'pr-6' : 'pr-3'} text-[11.5px] ${sel ? 'bg-[#2dd4bf]/15' : hit ? 'bg-amber/15' : 'hover:bg-ink-800/80'}`}
      style={{ height: ROW_H }}
      title={tip}
      onClick={(e) => (e.stopPropagation(), pick({ card: card.id, row: r.key }))}
      onDoubleClick={(e) => (e.stopPropagation(), open(card.id, r.key))}
      data-row={r.key}
    >
      <Handle type="target" id={`t:${r.key}`} position={Position.Left} className="!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-ink-500" isConnectable={false} />
      <span className="grid w-3.5 shrink-0 place-items-center">
        {r.kind === 'id' || r.identifier ? (
          <span className="text-[10px] text-amber" aria-label="identifier">
            ⚿
          </span>
        ) : r.kind === 'calculated' ? (
          <span className="font-serif text-[11px] italic text-cctv">ƒ</span>
        ) : r.kind === 'telemetry' ? (
          <span className={`h-1.5 w-1.5 rounded-full ${fed === undefined ? 'border border-ink-500' : fed ? 'bg-ok' : 'bg-ink-600'}`} />
        ) : r.ref ? (
          <Icon name="link" className="h-3 w-3 text-ink-400" />
        ) : r.kind === 'slot' ? (
          <Icon name="chip" className="h-3 w-3 text-ink-400" />
        ) : r.kind === 'kpi' ? (
          <Icon name="gauge" className="h-3 w-3 text-ink-400" />
        ) : r.kind === 'rule' ? (
          <Icon name="bell" className={`h-3 w-3 ${r.unit === 'critical' ? 'text-alarm' : r.unit === 'warning' ? 'text-warn' : 'text-ink-400'}`} />
        ) : r.kind === 'stream' ? (
          <Icon name="wave" className="h-3 w-3 text-ink-400" />
        ) : (
          <span className="h-1 w-1 rounded-full bg-ink-500" />
        )}
      </span>
      <span className={`truncate ${r.kind === 'id' ? 'font-mono text-ink-200' : 'text-ink-100'}`}>{r.label}</span>
      {r.required && r.kind === 'attribute' && <span className="text-[9.5px] text-ink-400">req</span>}
      {r.required && r.kind === 'slot' && <span className="text-[9.5px] text-ink-400">req</span>}
      <span className={`ml-auto truncate pl-2 font-mono text-[10px] ${value !== undefined ? 'text-ink-100' : 'text-ink-400'}`}>{value ?? (r.kind === 'slot' ? r.type : r.ref ? `→ ${r.ref}` : r.kind === 'rule' ? r.detail : (r.unit ?? r.type))}</span>
      <Handle
        type="source"
        id={`s:${r.key}`}
        position={Position.Right}
        className={linkable ? '!right-2 !h-3 !w-3 !min-w-0 !cursor-crosshair !border !border-ink-500 !bg-ink-900 group-hover:!border-amber hover:!bg-amber' : '!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-ink-500'}
        isConnectable={linkable}
        title={linkable ? 'Drag onto another kind to link them' : undefined}
      />
      {r.kind === 'calculated' && <Handle type="target" id={`c:${r.key}`} position={Position.Right} className="!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-[#7c9cff]" isConnectable={false} />}
    </div>
  );
}

const CardBox = memo(function CardBox({ id, data }: NodeProps<CardNode>) {
  const { card } = data;
  // A value added or shown since the card was measured: measure its dots again, or a drag from it cannot start.
  const remeasure = useUpdateNodeInternals();
  const rowKeys = card.shown.map((r) => r.key).join();
  useEffect(() => remeasure(id), [id, rowKeys, remeasure]);
  const { focus, lit, matches, counts, live, pick, toggle } = useContext(Ctx);
  const dim = (lit && !lit.has(card.id)) || (matches && !matches.has(card.id));
  const sel = focus?.card === card.id && !focus.row;
  const hidden = card.rows.length - card.shown.length;
  const groups: [string, SchemaRow[]][] = [];
  for (const r of card.shown) {
    const g = r.kind === 'id' ? 'attribute' : r.kind;
    const last = groups[groups.length - 1];
    if (last && last[0] === g) last[1].push(r);
    else groups.push([g, [r]]);
  }
  const n = card.kind === 'type' ? counts[card.ref] : undefined;
  const all = (g: string) => card.rows.filter((r) => (r.kind === 'id' ? 'attribute' : r.kind) === g).length;
  return (
    <div
      className={`overflow-hidden rounded-lg border bg-ink-900 shadow-lg transition-opacity ${sel ? 'border-[#2dd4bf]' : card.kind === 'type' ? 'border-ink-600' : 'border-dashed border-ink-500'} ${dim ? 'opacity-25' : ''}`}
      style={{ width: CARD_W }}
      aria-label={`${CARD_KIND[card.kind]} ${card.label}`}
    >
      <div className={`relative flex items-center gap-2 border-b border-ink-700 px-3 ${card.kind === 'type' ? 'bg-ink-800' : 'bg-ink-850'}`} style={{ height: CARD_HEAD }} onClick={(e) => (e.stopPropagation(), pick({ card: card.id }))}>
        <Handle type="target" id="t:__h" position={Position.Left} className="!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-ink-400" isConnectable={false} />
        <Icon name={CARD_ICON[card.kind] ?? card.icon ?? 'cube'} className="h-4 w-4 shrink-0 text-amber" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold text-ink-100">{card.label}</div>
          <div className="truncate text-[10px] text-ink-400">
            {card.kind === 'type' ? `${card.counts.attribute} attr · ${card.counts.telemetry} telemetry · ${card.counts.calculated} calc` : card.kind === 'kit' ? `kit · ${card.rows.length} parts` : card.kind === 'interface' ? 'shared properties' : card.kind === 'source' ? `source · ${card.rows.length} stream${card.rows.length === 1 ? '' : 's'}` : `${card.rows.length} ${card.kind === 'kpis' ? 'KPIs' : 'rules'}`}
          </div>
        </div>
        {n !== undefined && live && (
          <span className="tabular rounded bg-ink-700 px-1.5 py-0.5 text-[10px] text-ink-200" title="Objects of this type in the running twin">
            {n}
          </span>
        )}
        {card.kind === 'type' && (
          <button className="nodrag grid h-5 w-5 place-items-center rounded text-ink-400 hover:bg-ink-700 hover:text-ink-100" onClick={(e) => (e.stopPropagation(), toggle(card.id))} aria-label={card.expanded ? `Fold ${card.label}` : `Show all of ${card.label}`} title={card.expanded ? 'Fold' : 'Show every property'}>
            <Icon name="chevron" className={`h-3.5 w-3.5 transition ${card.expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
        <Handle type="source" id="s:__h" position={Position.Right} className="!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-ink-400" isConnectable={false} />
      </div>
      {groups.map(([g, rows]) => (
        <div key={g}>
          <div className="flex items-center px-3 text-[9.5px] font-medium uppercase tracking-[0.12em] text-ink-500" style={{ height: SECTION_H }}>
            {SECTION_TITLE[g as Section]}
            {!card.expanded && rows.length < all(g) && <span className="ml-1 normal-case tracking-normal">· {rows.length} of {all(g)}</span>}
          </div>
          {rows.map((r) => (
            <RowLine key={r.key} card={card} r={r} />
          ))}
        </div>
      ))}
      {hidden > 0 ? (
        <button className="nodrag w-full border-t border-ink-800 text-[10.5px] text-cctv hover:bg-ink-800" style={{ height: FOOT_H }} onClick={(e) => (e.stopPropagation(), toggle(card.id))}>
          Show all {card.rows.length - 1} properties
        </button>
      ) : (
        <div style={{ height: 6 }} />
      )}
    </div>
  );
});

const nodeTypes = { card: CardBox, area: AreaBox };

// ───────────────────────── canvas ─────────────────────────

function Canvas() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const [theme] = useTheme();
  const rf = useReactFlow();
  const editDraft = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  /** Apply a model edit to the draft and say what happened. */
  const apply = (r: EditResult) => {
    if (!r.ok) return notify(r.reason), false;
    editDraft((d) => r.apply(d));
    notify(`${r.done} Publish to put it live.`);
    return true;
  };
  const [adding, setAdding] = useState(false);

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(load<string[]>(OPEN_KEY, [])));
  const [expandAll, setExpandAll] = useState(false);
  const [layers, setLayers] = useState<Set<Layer>>(new Set(DEFAULT_LAYERS));
  const [values, setValues] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [hiddenAreas, setHiddenAreas] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>(() => load(POS_KEY, {}));
  const [focus, setFocus] = useState<Focus | null>(null);
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const [showHits, setShowHits] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => localStorage.setItem(OPEN_KEY, JSON.stringify([...expanded])), [expanded]);
  useEffect(() => localStorage.setItem(POS_KEY, JSON.stringify(moved)), [moved]);

  // The twin type of each object a KPI reads, from the running twin (stable text, so the diagram only rebuilds when it changes).
  const kpiTypes = useMemo(() => {
    const out: Record<string, string> = {};
    for (const k of def.kpis) for (const [t, ids] of Object.entries(report?.ids ?? {})) if (ids.includes(k.objectId)) out[k.objectId] = t;
    return JSON.stringify(out);
  }, [def.kpis, report?.ids]);
  const schema = useMemo(() => {
    const types = JSON.parse(kpiTypes) as Record<string, string>;
    return buildSchema(def, { expanded, expandAll, typeOfObject: (id) => types[id] });
  }, [def, expanded, expandAll, kpiTypes]);
  const visibleAreas = useMemo(() => new Set(schema.areas.filter((a) => !hiddenAreas.has(a))), [schema, hiddenAreas]);
  const placed = useMemo(() => layoutSchema(schema, visibleAreas), [schema, visibleAreas]);
  const hits = useMemo(() => searchSchema(schema, q, 400), [schema, q]);
  const matches = useMemo(() => {
    if (!q.trim()) return null;
    const m = new Map<string, Set<string>>();
    for (const h of hits) {
      const s = m.get(h.card) ?? new Set<string>();
      if (h.row) s.add(h.row);
      m.set(h.card, s);
    }
    return m;
  }, [hits, q]);
  const near = useMemo(() => (focus ? neighbours(schema, focus.card, focus.row, layers) : null), [schema, focus, layers]);

  const nodes = useMemo(() => {
    const ns: Node[] = placed.areas.map((a) => ({ id: `area:${a.area}`, type: 'area', position: { x: a.x, y: a.y }, data: { area: a.area, w: a.w, h: a.h }, draggable: false, selectable: false, focusable: false, zIndex: -1 }));
    for (const c of schema.cards) {
      const at = placed.cards[c.id];
      if (!at) continue;
      ns.push({ id: c.id, type: 'card', position: moved[c.id] ?? at, data: { card: c } });
    }
    return ns;
  }, [schema, placed, moved]);

  const edges = useMemo(() => {
    const shown = new Set(Object.keys(placed.cards));
    const rowShown = (card: string, row: string) => schema.cards.find((c) => c.id === card)?.shown.some((r) => r.key === row);
    return schema.edges
      .filter((e) => layers.has(e.layer) && shown.has(e.from) && shown.has(e.to))
      .map((e): Edge => {
        const on = near?.edges.has(e.id);
        const off = near ? !on : !!matches && !(matches.has(e.from) && matches.has(e.to));
        const color = on ? LIT : EDGE_COLOR[e.layer];
        return {
          id: e.id,
          source: e.from,
          target: e.to,
          sourceHandle: rowShown(e.from, e.fromRow) ? `s:${e.fromRow}` : 's:__h',
          targetHandle: e.layer === 'calc' ? `c:${e.toRow}` : rowShown(e.to, e.toRow) ? `t:${e.toRow}` : 't:__h',
          type: 'smoothstep',
          label: on || e.layer === 'relations' ? e.label : undefined,
          labelStyle: { fill: on ? LIT : '#a3abb8', fontSize: 10.5 },
          labelBgStyle: { fill: 'var(--color-ink-950)' },
          labelBgPadding: [4, 2],
          markerStart: e.fromEnd ? `cf-${e.fromEnd}${on ? '-lit' : ''}` : undefined,
          markerEnd: e.toEnd ? `cf-${e.toEnd}${on ? '-lit' : ''}` : undefined,
          style: { stroke: color, strokeWidth: on ? 2 : 1.3, strokeDasharray: DASH[e.layer], opacity: off ? 0.12 : 1 },
          zIndex: on ? 5 : 0,
        };
      });
  }, [schema, placed, layers, near, matches]);

  // React Flow keeps what it measured (sizes, where each row's line ends) on its own copy of the
  // cards. Merge each new layout into that copy: cards rebuilt without their measurements count as
  // not drawn yet, so they vanish and are measured again and again.
  const [rfNodes, setRfNodes] = useState<Node[]>(nodes);
  useEffect(() => {
    setRfNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return nodes.map((n) => {
        const o = old.get(n.id);
        return o ? { ...n, measured: o.measured, ...(o.dragging ? { position: o.position, dragging: true } : {}) } : n;
      });
    });
  }, [nodes]);
  const onNodesChange: OnNodesChange<Node> = useCallback((changes) => setRfNodes((ns) => changes.applyTo(ns)), []);
  // Where a card was put by hand is kept once the drag ends (not on every step of it).
  const onNodeDragStop = useCallback((_: unknown, _n: Node, dragged: Node[]) => {
    const cards = dragged.filter((x) => x.type === 'card');
    if (cards.length) setMoved((m) => ({ ...m, ...Object.fromEntries(cards.map((x) => [x.id, { x: Math.round(x.position.x), y: Math.round(x.position.y) }])) }));
  }, []);

  // A value's dot dropped on a card: link the value's kind to that kind.
  const onConnectEnd: OnConnectEnd = useCallback(
    (event, state) => {
      const from = state.fromNode?.id;
      const handle = state.fromHandle?.id;
      if (!from?.startsWith('type:') || !handle?.startsWith('s:')) return;
      const pt = 'changedTouches' in event ? event.changedTouches[0] : event;
      const onto = state.toNode?.id ?? (document.elementFromPoint(pt.clientX, pt.clientY)?.closest('.react-flow__node') as HTMLElement | null)?.dataset.id;
      if (!onto || onto === from) return;
      if (!onto.startsWith('type:') && !onto.startsWith('interface:')) return notify('Drop it on a kind of asset.');
      const r = newRelation(def, from.slice(5), handle.slice(2), onto.slice(onto.indexOf(':') + 1));
      if (apply(r)) setFocus({ card: from, row: handle.slice(2) });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [def],
  );

  const toggle = (card: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(card)) n.delete(card);
      else n.add(card);
      return n;
    });

  const exportPng = async () => {
    // Every card must be drawn (off-screen ones are skipped while browsing) and measured first.
    setExporting(true);
    await new Promise((r) => setTimeout(r, 600));
    const el = document.querySelector<HTMLElement>('.diagram-canvas .react-flow__viewport');
    if (!el) return setExporting(false);
    // The drawing's extent from the layout (and any card moved by hand).
    const boxes = [
      ...placed.areas.map((x) => ({ x: x.x, y: x.y, w: x.w, h: x.h })),
      ...schema.cards.filter((c) => placed.cards[c.id]).map((c) => ({ ...(moved[c.id] ?? placed.cards[c.id]), w: CARD_W, h: cardHeight(c) })),
    ];
    const x0 = Math.min(...boxes.map((x) => x.x));
    const y0 = Math.min(...boxes.map((x) => x.y));
    const b = { x: x0, y: y0, width: Math.max(...boxes.map((x) => x.x + x.w)) - x0, height: Math.max(...boxes.map((x) => x.y + x.h)) - y0 };
    const w = Math.min(8000, Math.ceil(b.width + 80));
    const h = Math.min(8000, Math.ceil(b.height + 80));
    const vp = getViewportForBounds(b, w, h, 0.05, 2, 0.02);
    const url = await toPng(el, {
      pixelRatio: 1,
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      width: w,
      height: h,
      style: { width: `${w}px`, height: `${h}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
    });
    setExporting(false);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(def.name ?? 'twin').replace(/[^\w-]+/g, '-')}-diagram.png`;
    a.click();
  };

  const goTo = (h: SchemaHit) => {
    const card = schema.cards.find((c) => c.id === h.card);
    if (!card) return;
    if (hiddenAreas.has(card.area)) setHiddenAreas((s) => new Set([...s].filter((a) => a !== card.area)));
    if (h.row && !card.shown.some((r) => r.key === h.row)) setExpanded((s) => new Set([...s, card.id]));
    setFocus({ card: h.card, row: h.row });
    setShowHits(false);
    // Centre on it from the layout (cards off screen are not drawn yet, so they cannot be measured).
    const at = moved[h.card] ?? placed.cards[h.card];
    if (at) {
      const i = h.row ? Math.max(0, card.rows.findIndex((r) => r.key === h.row)) : 0;
      const y = at.y + CARD_HEAD + (h.row ? i * ROW_H + SECTION_H * 2 : 120);
      setTimeout(() => rf.setCenter(at.x + CARD_W / 2, y, { zoom: 1, duration: 450 }), 60);
    }
  };

  const ctx: DiagramCtx = {
    focus,
    lit: near?.cards ?? null,
    matches: focus ? null : matches,
    live,
    samples: Object.fromEntries(Object.entries(report?.samples ?? {}).map(([t, s]) => [t, { ...s.props, __calc: s.calc, __id: s.id }])),
    values,
    counts: report?.counts ?? {},
    pick: setFocus,
    open: (card) => {
      const c = schema.cards.find((x) => x.id === card);
      if (c?.kind !== 'type') return;
      useStudio.getState().openAsset(c.ref);
    },
    toggle,
  };

  const focusCard = focus ? schema.cards.find((c) => c.id === focus.card) : undefined;
  const focusRow = focus?.row ? focusCard?.rows.find((r) => r.key === focus.row) : undefined;
  const list = hits.slice(0, 14);

  // "/" jumps to the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Ctx.Provider value={ctx}>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-ink-800 px-3 py-2">
          <div className="relative w-[340px]">
            <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
            <input
              ref={searchRef}
              className="field !pl-8"
              placeholder="Search types, properties, units, sources…  ( / )"
              aria-label="Search the diagram"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setCursor(0);
                setShowHits(true);
                setFocus(null);
              }}
              onFocus={() => setShowHits(true)}
              onBlur={() => setTimeout(() => setShowHits(false), 150)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') (e.preventDefault(), setCursor((c) => Math.min(c + 1, list.length - 1)));
                else if (e.key === 'ArrowUp') (e.preventDefault(), setCursor((c) => Math.max(c - 1, 0)));
                else if (e.key === 'Enter' && list[cursor]) goTo(list[cursor]);
                else if (e.key === 'Escape') (setQ(''), setShowHits(false), (e.target as HTMLInputElement).blur());
              }}
            />
            {showHits && q.trim() && (
              <ul className="absolute left-0 top-full z-50 mt-1 max-h-[60vh] w-[440px] overflow-y-auto rounded-lg border border-ink-700 bg-ink-900 py-1 shadow-2xl scroll-thin" role="listbox" aria-label="Search results">
                {list.map((h, i) => (
                  <li key={`${h.card}/${h.row ?? ''}`} role="option" aria-selected={i === cursor}>
                    <button className={`w-full px-3 py-1.5 text-left ${i === cursor ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`} onMouseDown={(e) => (e.preventDefault(), goTo(h))} onMouseEnter={() => setCursor(i)}>
                      <div className="truncate text-[12px] text-ink-100">{h.text}</div>
                      <div className="truncate text-[10.5px] text-ink-400">{h.detail}</div>
                    </button>
                  </li>
                ))}
                {!list.length && <li className="px-3 py-2 text-[12px] text-ink-400">Nothing matches “{q}”.</li>}
                {hits.length > list.length && <li className="px-3 py-1 text-[10.5px] text-ink-500">{hits.length - list.length} more: keep typing to narrow down</li>}
              </ul>
            )}
          </div>
          {q.trim() && <span className="text-[11px] text-ink-400">{matches?.size ?? 0} card(s) match</span>}
          <span className="mx-1 h-5 w-px bg-ink-800" />
          {LAYERS.map((l) => (
            <label key={l} className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-ink-300">
              <input
                type="checkbox"
                checked={layers.has(l)}
                onChange={() =>
                  setLayers((s) => {
                    const n = new Set(s);
                    if (n.has(l)) n.delete(l);
                    else n.add(l);
                    return n;
                  })
                }
              />
              <span className="inline-block w-4 border-t-2" style={{ borderColor: EDGE_COLOR[l], borderStyle: DASH[l] ? (l === 'inherits' || l === 'calc' ? 'dotted' : 'dashed') : 'solid' }} />
              {LAYER_LABEL[l]}
            </label>
          ))}
          <span className="relative">
            <button className="flex items-center gap-1 rounded-md border border-amber/50 px-2 py-1 text-[11.5px] text-ink-100 hover:bg-amber/10" onClick={() => setAdding((x) => !x)} aria-expanded={adding} title="Add a kind of asset to the model">
              <Icon name="plus" className="h-3.5 w-3.5 text-amber" /> New kind
            </button>
            {adding && (
              <NewKindForm
                areas={schema.areas.filter((a) => schema.cards.some((c) => c.area === a && c.kind === 'type'))}
                onCancel={() => setAdding(false)}
                onAdd={(label, area) => {
                  const r = newKind(def, label, area);
                  if (!apply(r) || !r.ok) return;
                  setAdding(false);
                  if (hiddenAreas.has(area)) setHiddenAreas((s) => new Set([...s].filter((a) => a !== area)));
                  setFocus({ card: `type:${r.id}` });
                }}
              />
            )}
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            {!live && <span className="mr-2 text-[11px] text-ink-500" title="With Vision open, cards show how many objects each type has, and a green dot on each reading that is arriving.">Open Vision for live counts</span>}
            <label className="mr-1 flex cursor-pointer items-center gap-1.5 text-[11.5px] text-ink-300" title="Show the latest value of each property (from one object of the type) in place of its unit">
              <input type="checkbox" checked={values} onChange={() => setValues((x) => !x)} disabled={!live} />
              Values
            </label>
            <button className="rounded-md px-2 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800 disabled:opacity-50" onClick={exportPng} disabled={exporting} title="Save the diagram as it is drawn now (all shown cards) as a PNG">
              {exporting ? 'Saving…' : 'PNG'}
            </button>
            <button className="rounded-md px-2 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800" onClick={() => (setExpandAll((x) => !x), setExpanded(new Set()))}>
              {expandAll ? 'Fold all' : 'Show every property'}
            </button>
            <button className="rounded-md px-2 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800" onClick={() => (setMoved({}), setTimeout(() => rf.fitView({ duration: 400 }), 50))} title="Put every card back in its area">
              Tidy up
            </button>
            <button className="rounded-md px-2 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800" onClick={() => rf.fitView({ duration: 400 })}>
              Fit
            </button>
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-ink-800 px-3 py-1.5" aria-label="Areas">
          <span className="mr-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-500">Areas</span>
          {schema.areas.map((a) => {
            const on = !hiddenAreas.has(a);
            return (
              <button
                key={a}
                aria-pressed={on}
                onClick={() =>
                  setHiddenAreas((s) => {
                    const n = new Set(s);
                    if (n.has(a)) n.delete(a);
                    else n.add(a);
                    return n;
                  })
                }
                onDoubleClick={() => setHiddenAreas(new Set(schema.areas.filter((x) => x !== a)))}
                title="Click to show or hide; double-click to show only this area"
                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${on ? 'border-ink-600 bg-ink-800 text-ink-100' : 'border-ink-800 text-ink-500 hover:text-ink-300'}`}
              >
                {a} <span className="tabular text-ink-400">{schema.cards.filter((c) => c.area === a).length}</span>
              </button>
            );
          })}
          {hiddenAreas.size > 0 && (
            <button className="ml-1 text-[11px] text-cctv hover:underline" onClick={() => setHiddenAreas(new Set())}>
              Show all
            </button>
          )}
        </div>
        <div className="diagram-canvas relative min-h-0 flex-1" aria-label="Diagram canvas">
          <svg className="absolute h-0 w-0" aria-hidden>
            <defs>
              {[false, true].map((lit) => (
                <g key={String(lit)}>
                  <marker id={`cf-many${lit ? '-lit' : ''}`} viewBox="0 0 20 20" refX="19" refY="10" markerWidth="16" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                    <path d="M4 3 V17 M6 10 L19 2 M6 10 L19 10 M6 10 L19 18" fill="none" stroke={lit ? LIT : EDGE_COLOR.relations} strokeWidth="1.5" />
                  </marker>
                  <marker id={`cf-one${lit ? '-lit' : ''}`} viewBox="0 0 20 20" refX="19" refY="10" markerWidth="16" markerHeight="16" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                    <path d="M9 3 V17 M14 3 V17 M2 10 H19" fill="none" stroke={lit ? LIT : EDGE_COLOR.relations} strokeWidth="1.5" />
                  </marker>
                </g>
              ))}
            </defs>
          </svg>
          <ReactFlow
            nodes={rfNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onPaneClick={() => setFocus(null)}
            onNodeClick={(_, n) => n.type === 'card' && setFocus({ card: n.id })}
            nodesConnectable
            onConnectEnd={onConnectEnd}
            connectionLineStyle={{ stroke: '#f5b041', strokeWidth: 1.6, strokeDasharray: '5 3' }}
            deleteKeyCode={null}
            className={theme === 'dark' ? 'dark' : ''}
            minZoom={0.08}
            maxZoom={1.8}
            fitView
            fitViewOptions={{ padding: 0.06, nodes: schema.cards.filter((c) => FIRST_VIEW.includes(c.area)).map((c) => ({ id: c.id })) }}
            proOptions={{ hideAttribution: true }}
            onlyRenderVisibleElements={!exporting}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--color-ink-600)" />
            <Controls showInteractive={false} position="bottom-right" />
            <MiniMap pannable zoomable position="top-right" style={{ background: 'var(--color-ink-900)', width: 180, height: 110 }} nodeColor={(n) => (n.type === 'area' ? 'transparent' : 'var(--color-ink-600)')} maskColor="color-mix(in srgb, var(--color-ink-950) 65%, transparent)" />
            <Panel position="top-left">
              <div className="flex flex-col items-start gap-2">
                {focusCard && (
                  <FocusPanel key={`${focusCard.id}/${focusRow?.key ?? ''}`} card={focusCard} row={focusRow} schemaEdges={schema.edges.filter((e) => near?.edges.has(e.id))} cards={schema.cards} onOpen={() => ctx.open(focusCard.id, focusRow?.key)} onClose={() => setFocus(null)}>
                    {focusCard.kind === 'type' && <EditSection card={focusCard} row={focusRow} cards={schema.cards} apply={apply} setFocus={setFocus} />}
                  </FocusPanel>
                )}
              </div>
            </Panel>
          </ReactFlow>
        </div>
      </div>
    </Ctx.Provider>
  );
}

function FocusPanel({ card, row, schemaEdges, cards, onOpen, onClose, children }: { card: SchemaCard; row?: SchemaRow; schemaEdges: ReturnType<typeof buildSchema>['edges']; cards: SchemaCard[]; onOpen: () => void; onClose: () => void; children?: React.ReactNode }) {
  const name = (id: string, row: string) => {
    const c = cards.find((x) => x.id === id);
    const r = row !== 'id' ? c?.rows.find((x) => x.key === row) : undefined;
    return `${c?.label ?? id}${r ? ` · ${r.label}` : ''}`;
  };
  return (
    <div className="w-[340px] rounded-lg border border-ink-700 bg-ink-900/95 p-3 text-[12px] shadow-2xl" aria-label="Selected in the diagram">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{row ? `${card.label} › ${row.label}` : card.label}</div>
          <div className="text-[11px] text-ink-400">
            {row ? (row.kind === 'id' ? 'Object id' : row.kind === 'slot' ? `Part: ${row.type}` : row.detail ? `${SECTION_TITLE[row.kind].replace(/s$/, '')} · ${row.detail}` : `${SECTION_TITLE[row.kind]} · ${row.type}${row.unit ? ` · ${row.unit}` : ''}`) : `${CARD_KIND[card.kind]} · ${card.area}`}
          </div>
        </div>
        <button onClick={onClose} className="text-ink-400 hover:text-ink-100" aria-label="Clear selection">
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>
      {!row && card.description && <p className="mt-1.5 text-[11.5px] text-ink-300">{card.description}</p>}
      {row?.fedBy && <p className="mt-1.5 text-[11.5px] text-ink-300">{row.fedBy.length ? `Fed by ${row.fedBy.join(', ')}` : 'No source feeds it yet.'}</p>}
      {row?.fn && <p className="mt-1.5 text-[11.5px] text-ink-300">Worked out by {row.fn}{row.inputs?.length ? ` from ${row.inputs.join(', ')}` : ''}</p>}
      {row?.kind === 'slot' && row.unit && <p className="mt-1.5 text-[11.5px] text-ink-300">{row.unit}</p>}
      {schemaEdges.length > 0 && (
        <ul className="mt-2 max-h-[180px] space-y-0.5 overflow-y-auto border-t border-ink-800 pt-2 scroll-thin">
          {schemaEdges.map((e) => (
            <li key={e.id} className="truncate text-[11.5px] text-ink-300">
              {name(e.from, e.fromRow)} <span className="text-ink-500">{e.fromEnd ? `(${e.fromEnd})` : ''}</span> <span className="text-[#2dd4bf]">{e.label}</span> {name(e.to, e.toRow)} <span className="text-ink-500">{e.toEnd ? `(${e.toEnd})` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {card.kind === 'type' && (
        <button onClick={onOpen} className="mt-2 text-[11.5px] text-cctv hover:underline">
          Open its asset page →
        </button>
      )}
      {children}
    </div>
  );
}

// ───────────────────────── editing ─────────────────────────

const VALUE_KINDS: { id: PropertyKind; label: string }[] = [
  { id: 'telemetry', label: 'Live reading' },
  { id: 'attribute', label: 'Detail' },
  { id: 'calculated', label: 'Calculated' },
];

function NewKindForm({ areas, onAdd, onCancel }: { areas: string[]; onAdd: (label: string, area: string) => void; onCancel: () => void }) {
  const [label, setLabel] = useState('');
  const [area, setArea] = useState(areas[0] ?? 'Other');
  return (
    <form
      className="absolute left-0 top-full z-50 mt-1 w-[300px] rounded-lg border border-ink-700 bg-ink-900 p-3 shadow-2xl"
      onSubmit={(e) => (e.preventDefault(), onAdd(label, area))}
      aria-label="New kind of asset"
    >
      <div className="mb-2 text-[12px] font-semibold text-ink-100">New kind of asset</div>
      <label className="block text-[11px] text-ink-400">
        Name
        <input autoFocus className="field mt-0.5" placeholder="e.g. Dozer" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
      </label>
      <label className="mt-2 block text-[11px] text-ink-400">
        Area
        <select className="field mt-0.5" value={area} onChange={(e) => setArea(e.target.value)}>
          {areas.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <p className="mt-2 text-[11px] text-ink-400">It starts with a name and an area. Add its values here, then map a source into it.</p>
      <div className="mt-2 flex justify-end gap-1.5">
        <button type="button" className="rounded-md px-2.5 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="rounded-md bg-amber px-2.5 py-1 text-[11.5px] font-medium text-ink-950 hover:bg-amber/90 disabled:opacity-50" disabled={!label.trim()}>
          Add
        </button>
      </div>
    </form>
  );
}

/** Edit a selected kind or value: add a value, link a value to another kind, remove (with what goes too). */
function EditSection({ card, row, cards, apply, setFocus }: { card: SchemaCard; row?: SchemaRow; cards: SchemaCard[]; apply: (r: EditResult) => boolean; setFocus: (f: Focus | null) => void }) {
  const def = useWorking();
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<PropertyKind>('telemetry');
  const [linkTo, setLinkTo] = useState('');
  const [confirm, setConfirm] = useState<Target | null>(null);
  const type = def.objectTypes.find((t) => t.id === card.ref);
  if (!type) return null;
  const isValue = row && (row.kind === 'attribute' || row.kind === 'telemetry' || row.kind === 'calculated');
  const link = row?.ref ? def.linkTypes.find((l) => l.from === type.id && l.resolve.by === 'property' && l.resolve.property === row.key) : undefined;
  const canLink = isValue && row.type === 'string' && !row.ref && !row.identifier && row.kind !== 'calculated' && row.key !== 'name';
  const others = cards.filter((c) => c.kind === 'type' && c.ref !== type.id).sort((a, b) => a.label.localeCompare(b.label));
  const impact = confirm ? impactOf(def, confirm) : [];
  const what = confirm?.kind === 'type' ? `the kind ${type.label}` : confirm?.kind === 'value' ? `${row?.label} from ${type.label}` : `the relation ${link?.label}`;

  if (confirm)
    return (
      <div className="mt-2 rounded-md border border-alarm/40 bg-alarm/[0.06] p-2.5" role="alertdialog" aria-label="Confirm removal">
        <div className="text-[12px] font-medium text-ink-100">Remove {what}?</div>
        {impact.length ? (
          <>
            <div className="mt-1 text-[11px] text-ink-300">Also in the draft:</div>
            <ul className="mt-1 max-h-[160px] space-y-0.5 overflow-y-auto scroll-thin">
              {impact.map((x, i) => (
                <li key={i} className="text-[11px] text-ink-300">
                  <span className={x.effect === 'removed' ? 'text-alarm' : 'text-warn'}>{x.effect === 'removed' ? 'Removed' : 'Changed'}</span> · {x.what}: {x.label}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="mt-1 text-[11px] text-ink-300">Nothing else uses it.</div>
        )}
        <div className="mt-1.5 text-[11px] text-ink-400">Only the draft changes. Vision keeps the published version until you publish; undo also works.</div>
        <div className="mt-2 flex justify-end gap-1.5">
          <button className="rounded-md px-2.5 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800" onClick={() => setConfirm(null)}>
            Cancel
          </button>
          <button
            className="rounded-md bg-alarm px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-alarm/90"
            onClick={() => {
              if (apply(remove(def, confirm))) setFocus(confirm.kind === 'type' ? null : { card: card.id });
              setConfirm(null);
            }}
          >
            Remove
          </button>
        </div>
      </div>
    );

  return (
    <div className="mt-2 space-y-2 border-t border-ink-800 pt-2" aria-label="Edit">
      {!row && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const r = newValue(type, label, kind);
            if (apply(r) && r.ok) (setLabel(''), setFocus({ card: card.id, row: r.id }));
          }}
        >
          <input className="field !h-7 min-w-0 flex-1 !text-[11.5px]" placeholder="Add a value, e.g. Engine hours" aria-label="New value name" value={label} onChange={(e) => setLabel(e.target.value)} />
          <select className="field !h-7 !w-[108px] !text-[11.5px]" aria-label="What kind of value" value={kind} onChange={(e) => setKind(e.target.value as PropertyKind)}>
            {VALUE_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          <button type="submit" className="rounded-md border border-ink-600 px-2 py-1 text-[11.5px] text-ink-100 hover:border-amber/60 disabled:opacity-40" disabled={!label.trim()}>
            Add
          </button>
        </form>
      )}
      {canLink && (
        <div>
          <div className="text-[11px] text-ink-400">Does {row.label} hold the id of another object? Drag its dot onto that kind, or pick it:</div>
          <div className="mt-1 flex items-center gap-1.5">
            <select className="field !h-7 min-w-0 flex-1 !text-[11.5px]" aria-label="Link to which kind" value={linkTo} onChange={(e) => setLinkTo(e.target.value)}>
              <option value="">Link to…</option>
              {others.map((c) => (
                <option key={c.ref} value={c.ref}>
                  {c.label}
                </option>
              ))}
            </select>
            <button className="rounded-md border border-ink-600 px-2 py-1 text-[11.5px] text-ink-100 hover:border-amber/60 disabled:opacity-40" disabled={!linkTo} onClick={() => apply(newRelation(def, type.id, row.key, linkTo)) && setLinkTo('')}>
              Link
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {link && (
          <button className="rounded-md border border-ink-600 px-2 py-1 text-[11.5px] text-ink-200 hover:border-alarm/60 hover:text-alarm" onClick={() => setConfirm({ kind: 'relation', id: link.id })}>
            Remove the relation
          </button>
        )}
        {isValue && row.key !== 'name' && (
          <button className="flex items-center gap-1 rounded-md border border-ink-600 px-2 py-1 text-[11.5px] text-ink-200 hover:border-alarm/60 hover:text-alarm" onClick={() => setConfirm({ kind: 'value', type: type.id, id: row.key })}>
            <Icon name="trash" className="h-3 w-3" /> Remove this value…
          </button>
        )}
        {!row && (
          <button className="flex items-center gap-1 rounded-md border border-ink-600 px-2 py-1 text-[11.5px] text-ink-200 hover:border-alarm/60 hover:text-alarm" onClick={() => setConfirm({ kind: 'type', id: type.id })}>
            <Icon name="trash" className="h-3 w-3" /> Remove this kind…
          </button>
        )}
      </div>
    </div>
  );
}

export function DiagramTab() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  );
}
