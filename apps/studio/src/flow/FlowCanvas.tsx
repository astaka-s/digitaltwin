import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, Controls, Handle, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeProps, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Icon } from '@platform/ui';
import type { RuntimeReport } from '@platform/runtime';
import { isLive, useStudio, useWorking } from '../state/studio';
import { buildFlow, type GNode, type LaneData, type StepData, type Tone } from './graph';

/**
 * The Studio's main screen: the whole twin as nodes and lines, from the
 * systems it reads to what it shows and shares. Read-only for now: a node's
 * settings open on its page. Lines move when data flows.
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
};

const Toggle = createContext<(key: string) => void>(() => {});

const HEADER = 62;
const ROW = 19;

function Ports({ d }: { d: StepData }) {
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
  const toggle = useContext(Toggle);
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

const StepNode = memo(({ data, selected }: NodeProps<Node<StepData>>) => (
  <div
    data-testid={`node-${data.kind}`}
    aria-label={`${KIND_LABEL[data.kind]}: ${data.title}`}
    className={`relative h-full w-full rounded-xl border bg-ink-850 shadow-lg shadow-black/30 transition ${selected ? 'border-amber ring-2 ring-amber/30' : data.kind === 'type' ? 'border-ink-700' : 'border-ink-600 hover:border-ink-500'}`}
  >
    <Header d={data} />
    <Ports d={data} />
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

function Canvas() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const setTab = useStudio((s) => s.setTab);
  const openDialog = useStudio((s) => s.openDialog);
  const live = isLive(report);
  const rates = usePipelineRates(report);
  const [expanded, setExpanded] = useState(readExpanded);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const rf = useReactFlow();

  const toggle = useCallback((key: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...n]));
      return n;
    });
    setMoved({});
  }, []);

  const graph = useMemo(() => buildFlow({ def, report, live, rates, expanded }), [def, report, live, rates, expanded]);

  const nodes: Node[] = useMemo(
    () =>
      graph.nodes.map((n: GNode) => ({
        id: n.id,
        type: n.type,
        position: moved[n.id] ?? n.position,
        data: n.data,
        parentId: n.parentId,
        extent: n.parentId ? ('parent' as const) : undefined,
        width: n.width,
        height: n.height,
        style: { width: n.width, height: n.height, ...(n.type === 'lane' ? { pointerEvents: 'none' as const } : {}) },
        draggable: n.type !== 'lane',
        selectable: n.type !== 'lane',
        selected: n.id === selected,
        zIndex: n.type === 'lane' ? -1 : n.parentId ? 2 : 1,
      })),
    [graph, moved, selected],
  );
  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const stroke = e.kind === 'data' ? (e.live ? COLOR.live : COLOR.data) : COLOR[e.kind];
        return {
          id: e.id,
          source: e.source,
          sourceHandle: e.sourceHandle,
          target: e.target,
          targetHandle: e.targetHandle,
          label: e.label,
          animated: !!e.live,
          zIndex: 3,
          style: { stroke, strokeWidth: e.kind === 'data' ? 1.8 : 1, strokeDasharray: e.dashed ? '5 4' : undefined, opacity: e.kind === 'use' ? 0.45 : e.kind === 'alert' ? 0.75 : 1 },
          labelStyle: { fill: '#aab3c0', fontSize: 10 },
          labelBgStyle: { fill: '#0b1017', fillOpacity: 0.9 },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
        };
      }),
    [graph],
  );

  const onNodesChange: OnNodesChange<Node> = useCallback((changes) => {
    const pos = changes.getByType('position').filter((c) => c.position);
    if (pos.length) setMoved((m) => ({ ...m, ...Object.fromEntries(pos.map((c) => [c.id, c.position!])) }));
  }, []);

  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !graph.nodes.length) return;
    fitted.current = true;
    requestAnimationFrame(() => rf.fitView({ padding: 0.06 }));
  }, [graph, rf]);

  const sel = graph.nodes.find((n) => n.id === selected);
  const sd = sel && sel.type !== 'lane' ? (sel.data as StepData) : null;
  const domains = graph.nodes.filter((n) => (n.data as StepData).kind === 'domain').map((n) => (n.data as StepData).toggleKey!);
  const sources = graph.nodes.filter((n) => (n.data as StepData).kind === 'source').map((n) => (n.data as StepData).toggleKey!);

  return (
    <Toggle.Provider value={toggle}>
      <div className="flex h-full min-h-0">
        <div className="relative min-w-0 flex-1" aria-label="Flow canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) => n.type !== 'lane' && setSelected(n.id)}
            onNodeDoubleClick={(_, n) => {
              const d = n.data as StepData;
              if (d.expandable && d.toggleKey) toggle(d.toggleKey);
            }}
            onPaneClick={() => setSelected(null)}
            nodesConnectable={false}
            className="dark"
            minZoom={0.15}
            maxZoom={1.8}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={{ type: 'default' }}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#2a3340" />
            <Controls showInteractive={false} position="bottom-right" />
            <MiniMap pannable zoomable position="top-right" style={{ background: '#0b1017', width: 180, height: 110 }} nodeColor={(n) => (n.type === 'lane' ? 'transparent' : '#3a4452')} maskColor="rgba(5,8,12,0.65)" />
            <Panel position="top-left">
              <div className="flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900/90 p-1 shadow-lg">
                <button onClick={() => openDialog('add-source')} className="flex items-center gap-1.5 rounded-md bg-amber px-2.5 py-1 text-[12px] font-medium text-ink-950 hover:bg-amber/90">
                  <Icon name="plus" className="h-3.5 w-3.5" /> Add source
                </button>
                <button
                  onClick={() => {
                    const all = [...domains, ...sources];
                    const open = all.every((k) => expanded.has(k));
                    const n = open ? new Set<string>() : new Set(all);
                    localStorage.setItem(EXPANDED_KEY, JSON.stringify([...n]));
                    setExpanded(n);
                    setMoved({});
                  }}
                  className="rounded-md px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-700"
                >
                  {[...domains, ...sources].every((k) => expanded.has(k)) ? 'Collapse all' : 'Expand all'}
                </button>
                <button onClick={() => rf.fitView({ padding: 0.06, duration: 300 })} className="rounded-md px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-700">
                  Fit
                </button>
                <span className="px-2 text-[11px] text-ink-400">{live ? 'Moving lines: data flowing now' : 'Open Vision to see data move'} · double-click a source or domain to open it</span>
              </div>
            </Panel>
          </ReactFlow>
        </div>
        {sd && (
          <aside aria-label="Node details" className="w-[340px] shrink-0 overflow-y-auto border-l border-ink-800 bg-ink-900 p-4">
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
              {sd.open &&
                (sd.open.href ? (
                  <a href={sd.open.href} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90">
                    {sd.open.label} <Icon name="external" className="h-3.5 w-3.5" />
                  </a>
                ) : (
                  <button
                    onClick={() => (sd.open!.sel ? select(sd.open!.sel, sd.open!.tab) : setTab(sd.open!.tab!))}
                    className="flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90"
                  >
                    {sd.open.label} <Icon name="arrow" className="h-3.5 w-3.5" />
                  </button>
                ))}
              {sd.expandable && (
                <button onClick={() => toggle(sd.toggleKey!)} className="rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
                  {sd.expanded ? 'Collapse' : sd.kind === 'source' ? 'Show streams' : 'Show twin types'}
                </button>
              )}
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-ink-500">Editing on the canvas (adding nodes, drawing lines) comes next. For now, a node’s settings open on its page.</p>
          </aside>
        )}
      </div>
    </Toggle.Provider>
  );
}

export function FlowTab() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  );
}
