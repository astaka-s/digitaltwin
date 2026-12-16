import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, Controls, Handle, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useUpdateNodeInternals, type Edge, type IsValidConnection, type Node, type NodeProps, type OnConnectEnd, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Icon } from '@platform/ui';
import type { RuntimeReport } from '@platform/runtime';
import { isLive, useStudio, useWorking } from '../state/studio';
import { buildFlow, domainOf, type GNode, type LaneData, type StepData, type Tone } from './graph';
import { addMenu, connect, newType, nextSteps, removeEdge, removeNode, type End, type NextStep, type Outcome } from './actions';
import { SettingsPanel } from './SettingsPanel';

/**
 * The Studio's main screen: the whole twin as nodes and lines, from the
 * systems it reads to what it shows and shares. Drawing a line from an
 * output makes the link it stands for (a pipeline, what a rule watches, what
 * a client may read); "+" offers what can follow. Lines move when data flows.
 */

const EXPANDED_KEY = 'studio.flow.expanded';
const TONE: Record<Tone, string> = { ok: 'bg-ok', warn: 'bg-warn', alarm: 'bg-alarm', off: 'bg-ink-500', idle: 'bg-ink-400' };
const COLOR = { live: '#2dd4bf', data: '#64707f', alert: '#c98a2b', use: '#566070', relation: '#8b93a1' };
const KIND_LABEL: Record<StepData['kind'], string> = {
  agent: 'Site agent',
  source: 'Source',
  pipeline: 'Pipeline',
  domain: 'Atlas domain',
  type: 'Twin type',
  rule: 'Alert rule',
  engine: 'AI engine',
  geofence: 'Geofences',
  alerts: 'Alerts',
  vision: 'Vision',
  api: 'API client',
  webhook: 'Webhook',
  erp: 'ERP system',
  historian: 'Historian',
};

interface CanvasCtx {
  toggle: (key: string) => void;
  plus: (node: string, handle: string, e: React.MouseEvent) => void;
}
const Ctx = createContext<CanvasCtx>({ toggle: () => {}, plus: () => {} });
/** Kinds whose outputs offer "+": what can follow them. */
const PLUS = new Set<StepData['kind']>(['source', 'domain', 'type', 'rule', 'alerts', 'agent']);
/** Kinds with a three-column settings panel. */
const SETTINGS = new Set<StepData['kind']>(['pipeline', 'rule', 'source', 'type', 'historian', 'webhook']);

const HEADER = 62;
const ROW = 19;

function Ports({ d, id }: { d: StepData; id: string }) {
  const { plus } = useContext(Ctx);
  const labelled = (ps: StepData['inputs']) => ps.some((p) => p.label);
  const at = (i: number, ps: StepData['inputs']) => (labelled(ps) ? HEADER + i * ROW + ROW / 2 : HEADER / 2);
  return (
    <>
      {d.inputs.map((p, i) => (
        <Handle key={`i${p.id}`} type="target" id={p.id} position={Position.Left} style={{ top: at(i, d.inputs) }} className="!h-2.5 !w-2.5 !border-ink-950 !bg-ink-300" />
      ))}
      {d.outputs.map((p, i) => (
        <Handle key={`o${p.id}`} type="source" id={p.id} position={Position.Right} style={{ top: at(i, d.outputs) }} className="!h-2.5 !w-2.5 !border-ink-950 !bg-ink-300" />
      ))}
      {PLUS.has(d.kind) &&
        d.outputs.map((p, i) => (
          <button
            key={`p${p.id}`}
            className="nodrag nopan absolute grid h-[18px] w-[18px] -translate-y-1/2 place-items-center rounded border border-ink-600 bg-ink-850 text-ink-300 opacity-0 transition hover:border-amber hover:text-amber group-hover:opacity-100 group-[.is-sel]:opacity-100"
            style={{ top: at(i, d.outputs), left: 'calc(100% + 14px)' }}
            onClick={(e) => (e.stopPropagation(), plus(id, p.id, e))}
            aria-label={`Add after ${d.title}${p.label ? ` · ${p.label}` : ''}`}
            title="What can follow"
          >
            <Icon name="plus" className="h-3 w-3" />
          </button>
        ))}
      {(labelled(d.inputs) || labelled(d.outputs)) && (
        <div className="absolute inset-x-0 border-t border-ink-700/60" style={{ top: HEADER }}>
          {Array.from({ length: Math.max(d.inputs.length, d.outputs.length) }, (_, i) => (
            <div key={i} className="flex h-[19px] items-center justify-between gap-2 px-3 text-[10.5px] text-ink-400">
              <span className="truncate">{d.inputs[i]?.label}</span>
              <span className="truncate text-right">{d.outputs[i]?.label}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Header({ d }: { d: StepData }) {
  const { toggle } = useContext(Ctx);
  return (
    <div className="flex items-start gap-2.5 px-3 pt-2.5" style={{ height: HEADER }}>
      <div className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-ink-800 text-amber">
        <Icon name={d.icon} className="h-4 w-4" />
        {d.tone && <span className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-ink-850 ${TONE[d.tone]}`} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[12.5px] font-medium text-ink-100">{d.title}</span>
          {d.badge && <span className="ml-auto shrink-0 rounded bg-ink-800 px-1.5 py-px font-mono text-[10px] text-ink-300">{d.badge}</span>}
        </div>
        <div className="truncate text-[10.5px] text-ink-400">{d.sub}</div>
      </div>
      {d.expandable && (
        <button
          className="nodrag -mr-1 grid h-6 w-6 shrink-0 place-items-center rounded text-ink-400 hover:bg-ink-700 hover:text-ink-100"
          onClick={(e) => (e.stopPropagation(), toggle(d.toggleKey!))}
          aria-label={d.expanded ? `Collapse ${d.title}` : `Expand ${d.title}`}
          title={d.expanded ? 'Collapse' : d.kind === 'source' ? 'Show streams' : 'Show twin types'}
        >
          <Icon name="chevron" className={`h-3.5 w-3.5 transition ${d.expanded ? '-rotate-90' : 'rotate-90'}`} />
        </button>
      )}
    </div>
  );
}

const StepNode = memo(({ id, data, selected }: NodeProps<Node<StepData>>) => (
  <div
    data-testid={`node-${data.kind}`}
    aria-label={`${KIND_LABEL[data.kind]}: ${data.title}`}
    className={`group relative h-full w-full rounded-xl border bg-ink-850 shadow-lg shadow-black/30 transition ${selected ? 'is-sel border-amber ring-2 ring-amber/30' : data.kind === 'type' ? 'border-ink-700' : 'border-ink-600 hover:border-ink-500'}`}
  >
    <Header d={data} />
    <Ports d={data} id={id} />
  </div>
));

const GroupNode = memo(({ data, selected }: NodeProps<Node<StepData>>) => (
  <div aria-label={`Atlas domain: ${data.title}`} className={`relative h-full w-full rounded-xl border border-dashed bg-ink-900/70 ${selected ? 'border-amber' : 'border-ink-600'}`}>
    <Header d={{ ...data, sub: data.sub }} />
    <Handle type="target" id="in" position={Position.Left} style={{ top: 22 }} className="!h-2.5 !w-2.5 !border-ink-950 !bg-ink-300" />
    <Handle type="source" id="out" position={Position.Right} style={{ top: 22 }} className="!h-2.5 !w-2.5 !border-ink-950 !bg-ink-300" />
  </div>
));

const LaneNode = memo(({ data }: NodeProps<Node<LaneData>>) => (
  <div className="h-full w-full rounded-2xl border border-ink-800/80 bg-ink-900/35">
    <div className="px-4 pt-3">
      <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-300">{data.title}</div>
      <div className="text-[10.5px] text-ink-500">{data.count ? data.about : `${data.about} · none yet`}</div>
    </div>
  </div>
));

const nodeTypes = { step: StepNode, group: GroupNode, lane: LaneNode };

/** Records written per second per pipeline, from two consecutive reports. */
function usePipelineRates(report: RuntimeReport | null) {
  const prev = useRef<{ at: number; since?: number; p: Record<string, number> } | null>(null);
  const [rates, setRates] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!report?.pipelines) return;
    const now = { at: report.at, since: report.pipelinesSince, p: Object.fromEntries(Object.entries(report.pipelines).map(([k, v]) => [k, v.written])) };
    const was = prev.current;
    if (was && was.since === now.since && now.at > was.at) {
      const dt = (now.at - was.at) / 1000;
      setRates(Object.fromEntries(Object.entries(now.p).map(([k, v]) => [k, Math.max(0, (v - (was.p[k] ?? v)) / dt)])));
    }
    prev.current = now;
  }, [report]);
  return rates;
}

function readExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

interface Picker {
  x: number;
  y: number;
  title: string;
  items: NextStep[];
}

function Canvas() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const setTab = useStudio((s) => s.setTab);
  const openDialog = useStudio((s) => s.openDialog);
  const openMapper = useStudio((s) => s.openMapper);
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const live = isLive(report);
  const rates = usePipelineRates(report);
  const [expanded, setExpanded] = useState(readExpanded);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [selEdge, setSelEdge] = useState<string | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [confirm, setConfirm] = useState<{ text: string; go: () => void } | null>(null);
  const [typeForm, setTypeForm] = useState(false);
  const [settings, setSettings] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const point = useRef({ x: 0, y: 0 });
  const rf = useReactFlow();

  const setOpen = useCallback((fn: (s: Set<string>) => void) => {
    setExpanded((s) => {
      const n = new Set(s);
      fn(n);
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...n]));
      return n;
    });
    setMoved({});
  }, []);
  const toggle = useCallback((key: string) => setOpen((n) => (n.has(key) ? n.delete(key) : n.add(key))), [setOpen]);

  const graph = useMemo(() => buildFlow({ def, report, live, rates, expanded }), [def, report, live, rates, expanded]);
  const saved = def.canvas?.positions;

  /** Shows a menu at a screen point, kept inside the canvas. */
  const showPicker = useCallback((title: string, items: NextStep[], at = point.current) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setPicker({ title, items, x: Math.min(Math.max(8, at.x - r.left), r.width - 330), y: Math.min(Math.max(8, at.y - r.top), r.height - 60 - items.length * 44) });
  }, []);

  /** Carries out what a line, a "+" item or a delete stands for. */
  const run = useCallback(
    (o: Outcome | NextStep['run']) => {
      setPicker(null);
      switch (o.kind) {
        case 'refuse':
          notify(o.reason);
          return;
        case 'choose':
          showPicker(o.title, o.items);
          return;
        case 'mapper':
          if (!o.stream) {
            const items = nextSteps(def, { node: `src:${o.source}` }).map((s) => (s.run.kind === 'mapper' ? { ...s, run: { ...s.run, objectType: o.objectType } } : s));
            showPicker('Which stream?', items);
            return;
          }
          openMapper({ source: o.source, stream: o.stream, objectType: o.objectType });
          return;
        case 'apply': {
          const go = () => {
            edit(o.apply);
            notify(o.done);
            if (o.select) {
              setSelected(o.select);
              setSelEdge(null);
            }
          };
          if (o.confirm) setConfirm({ text: o.confirm, go });
          else go();
          return;
        }
        case 'tab':
          setTab(o.tab);
          if (o.done) notify(o.done);
          return;
        case 'dialog':
          openDialog(o.dialog);
          return;
        case 'new-type':
          setTypeForm(true);
      }
    },
    [def, edit, notify, openDialog, openMapper, setTab, showPicker],
  );

  const plus = useCallback(
    (node: string, handle: string, e: React.MouseEvent) => {
      point.current = { x: e.clientX + 12, y: e.clientY - 12 };
      const items = nextSteps(def, { node, handle });
      if (!items.length) notify('Nothing to add after this yet.');
      else showPicker('What comes next?', items);
    },
    [def, notify, showPicker],
  );

  const ctx = useMemo(() => ({ toggle, plus }), [toggle, plus]);

  const nodes: Node[] = useMemo(
    () =>
      graph.nodes.map((n: GNode) => ({
        id: n.id,
        type: n.type,
        position: moved[n.id] ?? saved?.[n.id] ?? n.position,
        data: n.data,
        parentId: n.parentId,
        extent: n.parentId ? ('parent' as const) : undefined,
        width: n.width,
        height: n.height,
        style: { width: n.width, height: n.height, ...(n.type === 'lane' ? { pointerEvents: 'none' as const } : {}) },
        draggable: n.type !== 'lane',
        selectable: n.type !== 'lane',
        connectable: n.type !== 'lane',
        selected: n.id === selected,
        // Lines run under nodes (so a crossing line never blocks a click), but above an open domain's box.
        zIndex: n.type === 'lane' ? -1 : n.type === 'group' ? 1 : n.parentId ? 4 : 3,
      })),
    [graph, moved, saved, selected],
  );
  const children = useMemo(() => new Set(graph.nodes.filter((n) => n.parentId).map((n) => n.id)), [graph]);
  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const on = e.id === selEdge;
        const stroke = on ? '#f0b429' : e.kind === 'data' ? (e.live ? COLOR.live : COLOR.data) : COLOR[e.kind];
        return {
          id: e.id,
          source: e.source,
          sourceHandle: e.sourceHandle,
          target: e.target,
          targetHandle: e.targetHandle,
          label: e.label,
          animated: !!e.live,
          selected: on,
          zIndex: on ? 5 : children.has(e.source) || children.has(e.target) ? 2 : 0,
          style: { stroke, strokeWidth: on ? 2.6 : e.kind === 'data' ? 1.8 : 1, strokeDasharray: e.dashed ? '5 4' : undefined, opacity: on ? 1 : e.kind === 'use' ? 0.45 : e.kind === 'alert' ? 0.75 : 1 },
          labelStyle: { fill: '#aab3c0', fontSize: 10 },
          labelBgStyle: { fill: '#0b1017', fillOpacity: 0.9 },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
        };
      }),
    [graph, selEdge, children],
  );

  // React Flow keeps what it measured (sizes, handle positions) on its nodes. Keep its
  // copy and merge each new layout into it: nodes rebuilt without those measurements
  // count as not yet drawn, and they and their lines disappear until a reload.
  const [rfNodes, setRfNodes] = useState<Node[]>(nodes);
  const updateInternals = useUpdateNodeInternals();
  const portsOf = (n: Node) => (n.type === 'lane' ? '' : `${n.width}x${n.height}|${(n.data as StepData).inputs.map((p) => p.id)}|${(n.data as StepData).outputs.map((p) => p.id)}`);
  useEffect(() => {
    const changed: string[] = [];
    setRfNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return nodes.map((n) => {
        const o = old.get(n.id);
        if (!o) return n;
        if (portsOf(o) !== portsOf(n)) changed.push(n.id);
        return { ...n, measured: o.measured, ...(o.dragging ? { position: o.position, dragging: true } : {}) };
      });
    });
    // A node that grew or got new connection points is measured again.
    if (changed.length) requestAnimationFrame(() => updateInternals(changed));
  }, [nodes, updateInternals]);

  const onNodesChange: OnNodesChange<Node> = useCallback((changes) => {
    const pos = changes.getByType('position').filter((c) => c.position);
    setRfNodes((ns) => changes.applyTo(ns));
    if (pos.length) setMoved((m) => ({ ...m, ...Object.fromEntries(pos.map((c) => [c.id, c.position!])) }));
  }, []);

  /** Positions are part of the definition, so the layout travels with it. */
  const onNodeDragStop = useCallback(
    (_: unknown, _n: Node, dragged: Node[]) => {
      const ps = dragged.filter((x) => x.type !== 'lane');
      if (!ps.length) return;
      edit((d) => {
        d.canvas = { positions: { ...(d.canvas?.positions ?? {}), ...Object.fromEntries(ps.map((x) => [x.id, { x: Math.round(x.position.x), y: Math.round(x.position.y) }])) } };
      });
    },
    [edit],
  );

  const isValidConnection: IsValidConnection = useCallback(
    (c) => !!c.source && !!c.target && connect(def, { node: c.source, handle: c.sourceHandle }, { node: c.target, handle: c.targetHandle }).kind !== 'refuse',
    [def],
  );

  /** A line ends: on a node (or its body), it links them; on empty canvas, it offers what can follow. */
  const onConnectEnd: OnConnectEnd = useCallback(
    (event, st) => {
      if (!st.fromNode || !st.fromHandle) return;
      const pt = 'changedTouches' in event ? event.changedTouches[0] : event;
      point.current = { x: pt.clientX, y: pt.clientY };
      let toId: string | undefined = st.toNode?.id;
      let toHandle: string | null | undefined = st.toHandle?.id;
      if (!toId) {
        // Lines can lie over a node: look through them to the topmost node under the pointer.
        const el = document
          .elementsFromPoint(pt.clientX, pt.clientY)
          .map((x) => x.closest('.react-flow__node'))
          .find((x) => x && !x.getAttribute('data-id')?.startsWith('lane:'));
        toId = el?.getAttribute('data-id') ?? undefined;
        toHandle = undefined;
      }
      if (toId?.startsWith('lane:')) toId = undefined;
      const here: End = { node: st.fromNode.id, handle: st.fromHandle.id };
      if (st.fromHandle.type === 'target') {
        if (toId && toId !== here.node) run(connect(def, { node: toId, handle: toHandle }, here));
        return;
      }
      if (!toId) {
        const items = nextSteps(def, here);
        if (items.length) showPicker('What comes next?', items);
        return;
      }
      if (toId === here.node) return;
      run(connect(def, here, { node: toId, handle: toHandle }));
    },
    [def, run, showPicker],
  );

  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !graph.nodes.length) return;
    fitted.current = true;
    requestAnimationFrame(() => rf.fitView({ padding: 0.06 }));
  }, [graph, rf]);

  const sel = graph.nodes.find((n) => n.id === selected);
  const sd = sel && sel.type !== 'lane' ? (sel.data as StepData) : null;
  const se = graph.edges.find((e) => e.id === selEdge);
  const titleOf = (id: string) => (graph.nodes.find((n) => n.id === id)?.data as StepData | undefined)?.title ?? id;

  const del = useCallback(() => {
    if (selected) run(removeNode(def, selected));
    else if (se) run(removeEdge(def, { node: se.source, handle: se.sourceHandle }, { node: se.target, handle: se.targetHandle }, se.refs));
  }, [def, run, se, selected]);

  // Delete / Backspace removes the selection (asking first where it matters).
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPicker(null);
        return;
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
      if (settings || confirm || typeForm || picker || (!selected && !se)) return;
      e.preventDefault();
      del();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [del, settings, confirm, typeForm, picker, selected, se]);

  // A selected node that went away (deleted, or its domain collapsed) is no longer selected.
  useEffect(() => {
    if (selected && !graph.nodes.some((n) => n.id === selected)) setSelected(null);
    if (selEdge && !graph.edges.some((e) => e.id === selEdge)) setSelEdge(null);
  }, [graph, selected, selEdge]);

  const domains = graph.nodes.filter((n) => (n.data as StepData).kind === 'domain').map((n) => (n.data as StepData).toggleKey!);
  const sources = graph.nodes.filter((n) => (n.data as StepData).kind === 'source').map((n) => (n.data as StepData).toggleKey!);
  const openPage = (d: StepData) => (d.open?.sel ? select(d.open.sel, d.open.tab) : d.open?.tab ? setTab(d.open.tab) : undefined);
  const btn = 'rounded-md px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-700';

  return (
    <Ctx.Provider value={ctx}>
      <div className="flex h-full min-h-0">
        <div ref={box} className="relative min-w-0 flex-1" aria-label="Flow canvas">
          <ReactFlow
            nodes={rfNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_, n) => {
              if (n.type === 'lane') return;
              setSelected(n.id);
              setSelEdge(null);
            }}
            onEdgeClick={(_, e) => {
              setSelEdge(e.id);
              setSelected(null);
            }}
            onNodeDoubleClick={(_, n) => {
              const d = n.data as StepData;
              if (SETTINGS.has(d.kind)) setSettings(n.id);
              else if (d.expandable && d.toggleKey) toggle(d.toggleKey);
            }}
            onPaneClick={() => {
              setSelected(null);
              setSelEdge(null);
              setPicker(null);
            }}
            onMoveStart={() => setPicker(null)}
            isValidConnection={isValidConnection}
            onConnectEnd={onConnectEnd}
            connectionRadius={28}
            deleteKeyCode={null}
            className="dark"
            minZoom={0.15}
            maxZoom={1.8}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={{ type: 'default' }}
            connectionLineStyle={{ stroke: '#f0b429', strokeWidth: 1.8 }}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#2a3340" />
            <Controls showInteractive={false} position="bottom-right" />
            <MiniMap pannable zoomable position="top-right" style={{ background: '#0b1017', width: 180, height: 110 }} nodeColor={(n) => (n.type === 'lane' ? 'transparent' : '#3a4452')} maskColor="rgba(5,8,12,0.65)" />
            <Panel position="top-left">
              <div className="flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900/90 p-1 shadow-lg">
                <button
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    showPicker('Add to the twin', addMenu(), { x: r.left, y: r.bottom + 6 });
                  }}
                  className="flex items-center gap-1.5 rounded-md bg-amber px-2.5 py-1 text-[12px] font-medium text-ink-950 hover:bg-amber/90"
                >
                  <Icon name="plus" className="h-3.5 w-3.5" /> Add
                </button>
                <button
                  onClick={() => {
                    const all = [...domains, ...sources];
                    const open = all.every((k) => expanded.has(k));
                    setOpen((n) => {
                      n.clear();
                      if (!open) all.forEach((k) => n.add(k));
                    });
                  }}
                  className={btn}
                >
                  {[...domains, ...sources].every((k) => expanded.has(k)) ? 'Collapse all' : 'Expand all'}
                </button>
                <button onClick={() => rf.fitView({ padding: 0.06, duration: 300 })} className={btn}>
                  Fit
                </button>
                {saved && (
                  <button
                    onClick={() => {
                      edit((d) => delete d.canvas);
                      setMoved({});
                    }}
                    className={btn}
                    title="Forget where nodes were moved and lay them out again"
                  >
                    Tidy up
                  </button>
                )}
                <span className="px-2 text-[11px] text-ink-400">{live ? 'Moving lines: data flowing now' : 'Open Vision to see data move'} · drag from a dot to connect · double-click for settings</span>
              </div>
            </Panel>
          </ReactFlow>

          {picker && (
            <div role="menu" aria-label={picker.title} className="absolute z-10 w-[320px] overflow-hidden rounded-lg border border-ink-600 bg-ink-900 shadow-2xl" style={{ left: picker.x, top: picker.y }}>
              <div className="flex items-center border-b border-ink-800 px-3 py-1.5">
                <span className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{picker.title}</span>
                <button onClick={() => setPicker(null)} aria-label="Close menu" className="ml-auto grid h-5 w-5 place-items-center rounded text-ink-400 hover:bg-ink-700">
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </div>
              <ul className="max-h-[360px] overflow-y-auto py-1 scroll-thin">
                {picker.items.map((it) => (
                  <li key={it.id}>
                    <button role="menuitem" onClick={() => run(it.run)} className="flex w-full items-start gap-2.5 px-3 py-1.5 text-left hover:bg-ink-800">
                      <Icon name={it.icon} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber" />
                      <span className="min-w-0">
                        <span className="block text-[12.5px] text-ink-100">{it.label}</span>
                        {it.hint && <span className="block truncate text-[11px] text-ink-400">{it.hint}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {confirm && (
            <div className="absolute inset-0 z-30 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && setConfirm(null)}>
              <div role="alertdialog" aria-label="Confirm" className="w-[420px] rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-2xl">
                <p className="text-[13px] leading-relaxed text-ink-100">{confirm.text}</p>
                <p className="mt-1.5 text-[11.5px] text-ink-400">It changes the draft; Vision follows when you publish.</p>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setConfirm(null)} className="rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
                    Cancel
                  </button>
                  <button
                    autoFocus
                    onClick={() => {
                      confirm.go();
                      setConfirm(null);
                    }}
                    className="rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90"
                  >
                    Go ahead
                  </button>
                </div>
              </div>
            </div>
          )}

          {typeForm && (
            <NewTypeForm
              domains={[...new Set(def.objectTypes.filter((t) => t.id !== 'alert').map(domainOf))]}
              onCancel={() => setTypeForm(false)}
              onSave={(name, domain) => {
                const o = newType(def, name, domain);
                if (o.kind !== 'apply') return notify(o.kind === 'refuse' ? o.reason : '');
                edit(o.apply);
                notify(o.done);
                setOpen((n) => n.add(`dom:${domain.trim() || 'Other'}`));
                setSelected(o.select ?? null);
                setTypeForm(false);
              }}
            />
          )}

          {settings && (
            <SettingsPanel
              node={settings}
              onClose={() => setSettings(null)}
              onOpenPage={(() => {
                const d = graph.nodes.find((n) => n.id === settings)?.data as StepData | undefined;
                return d?.open && !d.open.href ? () => openPage(d) : undefined;
              })()}
            />
          )}
        </div>

        {(sd || se) && (
          <aside aria-label="Node details" className="w-[340px] shrink-0 overflow-y-auto border-l border-ink-800 bg-ink-900 p-4">
            {sd ? (
              <>
                <div className="flex items-start gap-2.5">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber/12 text-amber">
                    <Icon name={sd.icon} className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{KIND_LABEL[sd.kind]}</div>
                    <h2 className="text-[14px] font-semibold leading-snug text-ink-100">{sd.title}</h2>
                    {sd.sub && <p className="mt-0.5 break-words text-[11.5px] text-ink-400">{sd.sub}</p>}
                  </div>
                  <button onClick={() => setSelected(null)} aria-label="Close details" className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-700 hover:text-ink-100">
                    <Icon name="close" className="h-3.5 w-3.5" />
                  </button>
                </div>
                <dl className="mt-4 space-y-1.5 text-[12px]">
                  {sd.details.map(([k, v]) => (
                    <div key={k} className="flex gap-2 border-b border-ink-800 pb-1.5">
                      <dt className="w-24 shrink-0 text-ink-400">{k}</dt>
                      <dd className="min-w-0 flex-1 break-words text-ink-100">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-4 flex flex-wrap gap-2">
                  {SETTINGS.has(sd.kind) && (
                    <button onClick={() => setSettings(selected)} className="flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90">
                      <Icon name="edit" className="h-3.5 w-3.5" /> Settings
                    </button>
                  )}
                  {sd.open &&
                    (sd.open.href ? (
                      <a href={sd.open.href} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
                        {sd.open.label} <Icon name="external" className="h-3.5 w-3.5" />
                      </a>
                    ) : (
                      <button onClick={() => openPage(sd)} className="flex items-center gap-1.5 rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
                        {sd.open.label} <Icon name="arrow" className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  {sd.expandable && (
                    <button onClick={() => toggle(sd.toggleKey!)} className="rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
                      {sd.expanded ? 'Collapse' : sd.kind === 'source' ? 'Show streams' : 'Show twin types'}
                    </button>
                  )}
                  {!['vision', 'alerts', 'domain', 'geofence', 'engine', 'erp', 'agent'].includes(sd.kind) && (
                    <button onClick={del} className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] text-ink-400 hover:bg-alarm/10 hover:text-alarm" title="Delete (Del)">
                      <Icon name="trash" className="h-3.5 w-3.5" /> Delete
                    </button>
                  )}
                </div>
                <p className="mt-4 text-[11px] leading-relaxed text-ink-500">Drag from a dot on the right edge to another node to connect them, or onto empty canvas for suggestions. “+” shows what can follow.</p>
              </>
            ) : (
              se && (
                <>
                  <div className="flex items-start gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">Line</div>
                      <h2 className="text-[14px] font-semibold leading-snug text-ink-100">
                        {titleOf(se.source)} → {titleOf(se.target)}
                      </h2>
                      <p className="mt-0.5 text-[11.5px] text-ink-400">
                        {se.kind === 'data' ? (se.refs?.length ? `${se.refs.length} pipeline${se.refs.length > 1 ? 's' : ''}${se.live ? ', data flowing now' : ''}` : 'Data') : se.kind === 'relation' ? `Relation${se.label ? `: ${se.label}` : ''}` : se.kind === 'alert' ? 'Alerts' : 'Reads or uses'}
                      </p>
                    </div>
                    <button onClick={() => setSelEdge(null)} aria-label="Close details" className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-700 hover:text-ink-100">
                      <Icon name="close" className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {se.source.startsWith('pipe:') || se.target.startsWith('pipe:') ? (
                      <button onClick={() => setSettings(se.source.startsWith('pipe:') ? se.source : se.target)} className="flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90">
                        <Icon name="edit" className="h-3.5 w-3.5" /> Pipeline settings
                      </button>
                    ) : null}
                    <button onClick={del} className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] text-ink-400 hover:bg-alarm/10 hover:text-alarm" title="Delete (Del)">
                      <Icon name="trash" className="h-3.5 w-3.5" /> Delete line
                    </button>
                  </div>
                </>
              )
            )}
          </aside>
        )}
      </div>
    </Ctx.Provider>
  );
}

function NewTypeForm({ domains, onCancel, onSave }: { domains: string[]; onCancel: () => void; onSave: (name: string, domain: string) => void }) {
  const [name, setName] = useState('');
  const [domain, setDomain] = useState(domains[0] ?? 'Other');
  const [custom, setCustom] = useState('');
  const NEW = '__new';
  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-black/50" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form
        role="dialog"
        aria-label="New twin type"
        className="w-[400px] rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(name, domain === NEW ? custom : domain);
        }}
      >
        <h2 className="text-[14px] font-semibold">New twin type</h2>
        <p className="mt-0.5 text-[11.5px] text-ink-400">A kind of asset in the Atlas. It starts with a name and an area; a pipeline adds the rest.</p>
        <label className="mt-3 block">
          <span className="mb-1 block text-[10.5px] uppercase tracking-[0.1em] text-ink-400">Name</span>
          <input autoFocus className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Water truck" />
        </label>
        <label className="mt-3 block">
          <span className="mb-1 block text-[10.5px] uppercase tracking-[0.1em] text-ink-400">Domain</span>
          <select className="field" value={domain} onChange={(e) => setDomain(e.target.value)}>
            {domains.map((d) => (
              <option key={d}>{d}</option>
            ))}
            <option value={NEW}>A new domain…</option>
          </select>
          {domain === NEW && <input className="field mt-1.5" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Domain name" aria-label="New domain name" />}
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()} className="rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90 disabled:opacity-50">
            Add twin type
          </button>
        </div>
      </form>
    </div>
  );
}

export function FlowTab() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  );
}
