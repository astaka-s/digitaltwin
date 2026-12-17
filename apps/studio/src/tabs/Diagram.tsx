import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, Controls, Handle, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeProps, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { PropertyKind } from '@platform/contracts';
import { KIND_LABELS } from '@platform/runtime';
import { Icon, useTheme } from '@platform/ui';
import { isLive, useStudio, useWorking } from '../state/studio';
import { buildSchema, CARD_HEAD, CARD_W, FOOT_H, LAYER_LABEL, layoutSchema, neighbours, ROW_H, SECTION_H, searchSchema, type Layer, type SchemaCard, type SchemaHit, type SchemaRow } from '../lib/schema';

/**
 * Atlas › Diagram: every twin type as a table card (attributes, telemetry,
 * calculated), with the relations between them, the kits and their parts,
 * and the shared property sets. Search finds a type or a property and takes
 * you to it; clicking lights up what it connects to; double-click opens it in
 * Twin types.
 */

const POS_KEY = 'studio.diagram.positions';
const OPEN_KEY = 'studio.diagram.expanded';
const LAYERS: Layer[] = ['relations', 'kits', 'inherits'];
const SECTION_TITLE: Record<PropertyKind | 'slot', string> = { ...KIND_LABELS, slot: 'Parts' } as Record<PropertyKind | 'slot', string>;
const EDGE_COLOR: Record<Layer, string> = { relations: '#8b93a1', kits: '#c98a2b', inherits: '#566070' };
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
  const { focus, matches, live, samples, pick, open } = useContext(Ctx);
  const sel = focus?.card === card.id && focus.row === r.key;
  const hit = matches?.get(card.id)?.has(r.key);
  const sample = card.kind === 'type' ? samples[card.ref] : undefined;
  const fed = r.kind === 'telemetry' && live ? sample?.[r.key] !== undefined : undefined;
  const tip = [
    r.kind === 'slot' ? `Part: ${r.type}${r.required ? ' (required)' : ''}` : `${r.kind === 'id' ? 'Object id' : SECTION_TITLE[r.kind]} · ${r.type ?? ''}${r.unit ? ` · ${r.unit}` : ''}`,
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
      className={`nodrag relative flex cursor-pointer items-center gap-1.5 px-3 text-[11.5px] ${sel ? 'bg-[#2dd4bf]/15' : hit ? 'bg-amber/15' : 'hover:bg-ink-800/80'}`}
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
        ) : (
          <span className="h-1 w-1 rounded-full bg-ink-500" />
        )}
      </span>
      <span className={`truncate ${r.kind === 'id' ? 'font-mono text-ink-200' : 'text-ink-100'}`}>{r.label}</span>
      {r.required && r.kind === 'attribute' && <span className="text-[9.5px] text-ink-400">req</span>}
      {r.required && r.kind === 'slot' && <span className="text-[9.5px] text-ink-400">req</span>}
      <span className="ml-auto truncate pl-2 font-mono text-[10px] text-ink-400">{r.kind === 'slot' ? r.type : r.ref ? `→ ${r.ref}` : (r.unit ?? r.type)}</span>
      <Handle type="source" id={`s:${r.key}`} position={Position.Right} className="!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-ink-500" isConnectable={false} />
    </div>
  );
}

const CardBox = memo(function CardBox({ data }: NodeProps<CardNode>) {
  const { card } = data;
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
      aria-label={`${card.kind === 'type' ? 'Twin type' : card.kind === 'kit' ? 'Kit' : 'Shared properties'} ${card.label}`}
    >
      <div className={`relative flex items-center gap-2 border-b border-ink-700 px-3 ${card.kind === 'type' ? 'bg-ink-800' : 'bg-ink-850'}`} style={{ height: CARD_HEAD }} onClick={(e) => (e.stopPropagation(), pick({ card: card.id }))}>
        <Handle type="target" id="t:__h" position={Position.Left} className="!h-1.5 !w-1.5 !min-w-0 !border-0 !bg-ink-400" isConnectable={false} />
        <Icon name={card.kind === 'kit' ? 'layers' : card.kind === 'interface' ? 'copy' : (card.icon ?? 'cube')} className="h-4 w-4 shrink-0 text-amber" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold text-ink-100">{card.label}</div>
          <div className="truncate text-[10px] text-ink-400">
            {card.kind === 'type' ? `${card.counts.attribute} attr · ${card.counts.telemetry} telemetry · ${card.counts.calculated} calc` : card.kind === 'kit' ? `kit · ${card.rows.length} parts` : 'shared properties'}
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
            {SECTION_TITLE[g as PropertyKind | 'slot']}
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
  const select = useStudio((s) => s.select);
  const live = isLive(report);
  const [theme] = useTheme();
  const rf = useReactFlow();

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(load<string[]>(OPEN_KEY, [])));
  const [expandAll, setExpandAll] = useState(false);
  const [layers, setLayers] = useState<Set<Layer>>(new Set(['relations', 'kits']));
  const [hiddenAreas, setHiddenAreas] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>(() => load(POS_KEY, {}));
  const [focus, setFocus] = useState<Focus | null>(null);
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const [showHits, setShowHits] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => localStorage.setItem(OPEN_KEY, JSON.stringify([...expanded])), [expanded]);
  useEffect(() => localStorage.setItem(POS_KEY, JSON.stringify(moved)), [moved]);

  const schema = useMemo(() => buildSchema(def, { expanded, expandAll }), [def, expanded, expandAll]);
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
          targetHandle: rowShown(e.to, e.toRow) ? `t:${e.toRow}` : 't:__h',
          type: 'smoothstep',
          label: on || e.layer === 'relations' ? e.label : undefined,
          labelStyle: { fill: on ? LIT : '#a3abb8', fontSize: 10.5 },
          labelBgStyle: { fill: 'var(--color-ink-950)' },
          labelBgPadding: [4, 2],
          markerStart: e.fromEnd ? `cf-${e.fromEnd}${on ? '-lit' : ''}` : undefined,
          markerEnd: e.toEnd ? `cf-${e.toEnd}${on ? '-lit' : ''}` : undefined,
          style: { stroke: color, strokeWidth: on ? 2 : 1.3, strokeDasharray: e.layer === 'kits' ? '6 4' : e.layer === 'inherits' ? '2 4' : undefined, opacity: off ? 0.12 : 1 },
          zIndex: on ? 5 : 0,
        };
      });
  }, [schema, placed, layers, near, matches]);

  const onNodesChange: OnNodesChange = (changes) => {
    const upd: Record<string, { x: number; y: number }> = {};
    for (const c of changes) if (c.type === 'position' && c.position && !c.id.startsWith('area:')) upd[c.id] = c.position;
    if (Object.keys(upd).length) setMoved((m) => ({ ...m, ...upd }));
  };

  const toggle = (card: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(card)) n.delete(card);
      else n.add(card);
      return n;
    });

  const goTo = (h: SchemaHit) => {
    const card = schema.cards.find((c) => c.id === h.card);
    if (!card) return;
    if (hiddenAreas.has(card.area)) setHiddenAreas((s) => new Set([...s].filter((a) => a !== card.area)));
    if (h.row && !card.shown.some((r) => r.key === h.row)) setExpanded((s) => new Set([...s, card.id]));
    setFocus({ card: h.card, row: h.row });
    setShowHits(false);
    // After the card has its new size and place.
    setTimeout(() => rf.fitView({ nodes: [{ id: h.card }], duration: 450, maxZoom: 1.15, padding: 0.5 }), 60);
  };

  const ctx: DiagramCtx = {
    focus,
    lit: near?.cards ?? null,
    matches: focus ? null : matches,
    live,
    samples: Object.fromEntries(Object.entries(report?.samples ?? {}).map(([t, s]) => [t, s.props])),
    counts: report?.counts ?? {},
    pick: setFocus,
    open: (card, row) => {
      const c = schema.cards.find((x) => x.id === card);
      if (c?.kind !== 'type') return;
      select(row && row !== 'id' ? { kind: 'property', type: c.ref, id: row } : { kind: 'type', id: c.ref }, 'ontology');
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
              <span className="inline-block w-4 border-t-2" style={{ borderColor: EDGE_COLOR[l], borderStyle: l === 'kits' ? 'dashed' : l === 'inherits' ? 'dotted' : 'solid' }} />
              {LAYER_LABEL[l]}
            </label>
          ))}
          <span className="ml-auto flex items-center gap-1.5">
            {!live && <span className="mr-2 text-[11px] text-ink-500" title="With Vision open, cards show how many objects each type has, and a green dot on each reading that is arriving.">Open Vision for live counts</span>}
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
        <div className="relative min-h-0 flex-1" aria-label="Diagram canvas">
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
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onPaneClick={() => setFocus(null)}
            onNodeClick={(_, n) => n.type === 'card' && setFocus({ card: n.id })}
            nodesConnectable={false}
            deleteKeyCode={null}
            className={theme === 'dark' ? 'dark' : ''}
            minZoom={0.08}
            maxZoom={1.8}
            fitView
            fitViewOptions={{ padding: 0.06, nodes: schema.cards.filter((c) => FIRST_VIEW.includes(c.area)).map((c) => ({ id: c.id })) }}
            proOptions={{ hideAttribution: true }}
            onlyRenderVisibleElements
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--color-ink-600)" />
            <Controls showInteractive={false} position="bottom-right" />
            <MiniMap pannable zoomable position="top-right" style={{ background: 'var(--color-ink-900)', width: 180, height: 110 }} nodeColor={(n) => (n.type === 'area' ? 'transparent' : 'var(--color-ink-600)')} maskColor="color-mix(in srgb, var(--color-ink-950) 65%, transparent)" />
            <Panel position="top-left">
              <div className="flex flex-col items-start gap-2">
                {focusCard && <FocusPanel card={focusCard} row={focusRow} schemaEdges={schema.edges.filter((e) => near?.edges.has(e.id))} cards={schema.cards} onOpen={() => ctx.open(focusCard.id, focusRow?.key)} onClose={() => setFocus(null)} />}
              </div>
            </Panel>
          </ReactFlow>
        </div>
      </div>
    </Ctx.Provider>
  );
}

function FocusPanel({ card, row, schemaEdges, cards, onOpen, onClose }: { card: SchemaCard; row?: SchemaRow; schemaEdges: ReturnType<typeof buildSchema>['edges']; cards: SchemaCard[]; onOpen: () => void; onClose: () => void }) {
  const name = (id: string) => cards.find((c) => c.id === id)?.label ?? id;
  return (
    <div className="w-[340px] rounded-lg border border-ink-700 bg-ink-900/95 p-3 text-[12px] shadow-2xl" aria-label="Selected in the diagram">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{row ? `${card.label} › ${row.label}` : card.label}</div>
          <div className="text-[11px] text-ink-400">
            {row ? (row.kind === 'id' ? 'Object id' : row.kind === 'slot' ? `Part: ${row.type}` : `${SECTION_TITLE[row.kind]} · ${row.type}${row.unit ? ` · ${row.unit}` : ''}`) : card.kind === 'type' ? `Twin type · ${card.area}` : card.kind === 'kit' ? 'Kit' : 'Shared properties'}
          </div>
        </div>
        <button onClick={onClose} className="text-ink-400 hover:text-ink-100" aria-label="Clear selection">
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>
      {!row && card.description && <p className="mt-1.5 text-[11.5px] text-ink-300">{card.description}</p>}
      {row?.fedBy && <p className="mt-1.5 text-[11.5px] text-ink-300">{row.fedBy.length ? `Fed by ${row.fedBy.join(', ')}` : 'No source feeds it yet.'}</p>}
      {row?.fn && <p className="mt-1.5 text-[11.5px] text-ink-300">Worked out by {row.fn}</p>}
      {row?.kind === 'slot' && row.unit && <p className="mt-1.5 text-[11.5px] text-ink-300">{row.unit}</p>}
      {schemaEdges.length > 0 && (
        <ul className="mt-2 max-h-[180px] space-y-0.5 overflow-y-auto border-t border-ink-800 pt-2 scroll-thin">
          {schemaEdges.map((e) => (
            <li key={e.id} className="truncate text-[11.5px] text-ink-300">
              {name(e.from)} <span className="text-ink-500">{e.fromEnd ? `(${e.fromEnd})` : ''}</span> <span className="text-[#2dd4bf]">{e.label}</span> {name(e.to)} <span className="text-ink-500">{e.toEnd ? `(${e.toEnd})` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {card.kind === 'type' && (
        <button onClick={onOpen} className="mt-2 text-[11.5px] text-cctv hover:underline">
          Open in Twin types →
        </button>
      )}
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
