import type { PackageDef, ObjectTypeDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';
import type { Selection, TabId } from '../state/studio';

/**
 * The definition as a graph, left to right: Source → Atlas → Intelligence →
 * Vision → Outputs. Every line is something the definition says (a mapping,
 * a rule on a type, an API client's access). Sources and Atlas domains start
 * collapsed: one node each, with one line per pair that summarises the
 * pipelines between them; expanding shows streams, twin types and a node
 * per pipeline.
 */

export type Tone = 'ok' | 'warn' | 'alarm' | 'off' | 'idle';
export interface Port {
  id: string;
  label?: string;
}
export interface Open {
  tab?: TabId;
  sel?: Selection;
  href?: string;
  label: string;
}
export interface StepData {
  [k: string]: unknown;
  kind: 'agent' | 'source' | 'pipeline' | 'domain' | 'type' | 'rule' | 'engine' | 'geofence' | 'alerts' | 'vision' | 'api' | 'webhook' | 'erp' | 'historian';
  title: string;
  sub?: string;
  icon: string;
  tone?: Tone;
  /** Right-hand badge, e.g. "1,204 twins" or "12/s". */
  badge?: string;
  inputs: Port[];
  outputs: Port[];
  /** Collapsible (sources, domains) and whether it is open. */
  expandable?: boolean;
  expanded?: boolean;
  /** Key in the expanded set. */
  toggleKey?: string;
  details: [string, string][];
  open?: Open;
  lane: LaneId;
}
export interface LaneData {
  [k: string]: unknown;
  title: string;
  about: string;
  count: number;
}

export type LaneId = 'agents' | 'sources' | 'pipelines' | 'atlas' | 'intelligence' | 'vision' | 'outputs';
export const LANES: { id: LaneId; title: string; about: string; x: number; w: number }[] = [
  { id: 'agents', title: 'Site agents', about: 'Programs at the site that reach what the cloud cannot', x: 0, w: 230 },
  { id: 'sources', title: 'Source', about: 'Systems the twin reads', x: 280, w: 250 },
  { id: 'pipelines', title: 'Pipelines', about: 'Filter, calculate, check, map', x: 590, w: 200 },
  { id: 'atlas', title: 'Atlas', about: 'What exists and how it connects', x: 850, w: 280 },
  { id: 'intelligence', title: 'Intelligence', about: 'Rules, AI and alerts', x: 1200, w: 250 },
  { id: 'vision', title: 'Vision', about: 'The 3D twin dashboard', x: 1820, w: 240 },
  { id: 'outputs', title: 'Outputs', about: 'API, webhooks, ERP', x: 2130, w: 250 },
];
const laneX = (id: LaneId) => LANES.find((l) => l.id === id)!;

export interface GNode {
  id: string;
  type: 'step' | 'group' | 'lane';
  position: { x: number; y: number };
  data: StepData | LaneData;
  parentId?: string;
  width?: number;
  height?: number;
}
export interface GEdge {
  id: string;
  source: string;
  sourceHandle?: string;
  target: string;
  targetHandle?: string;
  label?: string;
  live?: boolean;
  dashed?: boolean;
  kind: 'data' | 'relation' | 'alert' | 'use';
  /** What the line stands for: pipeline ids, or a relation's id. */
  refs?: string[];
}

export interface FlowInput {
  def: PackageDef;
  report: RuntimeReport | null;
  live: boolean;
  /** Records written per second, by mapping id (from consecutive reports). */
  rates: Record<string, number>;
  expanded: Set<string>;
}

const OTHER = 'Other';
export const domainOf = (t: ObjectTypeDef) => t.category ?? OTHER;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const fmt = (n: number) => (n >= 100 ? Math.round(n).toLocaleString() : n >= 10 ? n.toFixed(0) : n.toFixed(1));
const rate = (n: number) => (n > 0 ? `${fmt(n)}/s` : undefined);

const NODE_H = 66;
const PORT_ROW = 19;
const GAP = 22;
const TOP = 74;
const TYPE_H = 44;

/** Height of a step node: its header, plus one row per extra port. */
export const stepHeight = (d: StepData) => NODE_H + Math.max(0, Math.max(d.inputs.filter((p) => p.label).length, d.outputs.filter((p) => p.label).length) - 0) * PORT_ROW;

export function buildFlow({ def, report, live, rates, expanded }: FlowInput): { nodes: GNode[]; edges: GEdge[] } {
  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  const counts = report?.counts ?? {};
  const typesOf = (idOrIface: string) => def.objectTypes.filter((t) => t.id === idOrIface || t.interfaces?.includes(idOrIface));
  const typeById = new Map(def.objectTypes.map((t) => [t.id, t]));
  const domains = [...new Set(def.objectTypes.filter((t) => t.id !== 'alert').map(domainOf))];
  const isOpen = (key: string) => expanded.has(key);

  // Where a type's lines end: the type when its domain is open, else the domain.
  const typeEnd = (t: ObjectTypeDef) => (isOpen(`dom:${domainOf(t)}`) ? `type:${t.id}` : `dom:${slug(domainOf(t))}`);
  const edgeIds = new Set<string>();
  const addEdge = (e: Omit<GEdge, 'id'> & { id?: string }) => {
    const id = e.id ?? `${e.source}:${e.sourceHandle ?? ''}>${e.target}:${e.targetHandle ?? ''}`;
    if (e.source === e.target) return;
    if (edgeIds.has(id)) {
      // Several things behind one line (a collapsed domain): it stands for all of them.
      const was = edges.find((x) => x.id === id);
      if (was && e.refs) was.refs = [...new Set([...(was.refs ?? []), ...e.refs])];
      return;
    }
    edgeIds.add(id);
    edges.push({ ...e, id });
  };

  // ── Site agents
  const lanes: Record<LaneId, StepData[]> = { agents: [], sources: [], pipelines: [], atlas: [], intelligence: [], vision: [], outputs: [] };
  const step = (id: string, d: StepData) => {
    nodes.push({ id, type: 'step', position: { x: 0, y: 0 }, data: d });
    lanes[d.lane].push(d);
    (d as StepData & { _id: string })._id = id;
  };
  for (const a of def.agents ?? []) {
    const st = report?.agents?.agents[a.id];
    step(`agent:${a.id}`, {
      kind: 'agent',
      lane: 'agents',
      title: a.label,
      sub: st ? st.state : 'not reporting',
      icon: 'server',
      tone: !live ? 'off' : st?.state === 'online' ? 'ok' : 'warn',
      inputs: [],
      outputs: [{ id: 'out' }],
      details: [
        ['Id', a.id],
        ['State', st?.state ?? 'unknown'],
      ],
      open: { tab: 'agents', label: 'Open in Site agents' },
    });
  }

  // ── Sources
  for (const s of def.sources) {
    const st = report?.sources.find((x) => x.sourceId === s.id);
    const open = isOpen(`src:${s.id}`);
    const srcRate = st?.rate ?? 0;
    const used = new Set(def.mappings.filter((m) => m.source === s.id).map((m) => m.stream));
    step(`src:${s.id}`, {
      kind: 'source',
      lane: 'sources',
      title: s.label,
      sub: `${s.connector}${s.runsOn ? ` · runs on ${s.runsOn === 'browser' ? 'Vision' : s.runsOn}` : ''}`,
      icon: s.connector === 'simulator' ? 'play' : s.connector.includes('mqtt') ? 'wave' : s.connector.includes('erp') ? 'briefcase' : s.connector.includes('tracker') ? 'gps' : 'database',
      tone: !s.enabled ? 'off' : !live ? 'idle' : !st ? 'idle' : st.state === 'ok' ? 'ok' : st.state === 'off' ? 'off' : 'warn',
      badge: live ? rate(srcRate) : undefined,
      inputs: s.runsOn === 'agent' ? [{ id: 'in' }] : [],
      outputs: open ? s.streams.map((x) => ({ id: `s:${x.id}`, label: `${x.label}${used.has(x.id) ? '' : ' (not mapped)'}` })) : [{ id: 'out' }],
      expandable: s.streams.length > 0,
      expanded: open,
      toggleKey: `src:${s.id}`,
      details: [
        ['Connector', s.connector],
        ['Runs on', s.runsOn === 'browser' ? 'Vision (this browser)' : s.runsOn ?? 'cloud'],
        ['Owner', s.owner ?? '—'],
        ['Location', s.location ?? '—'],
        ['Streams', `${s.streams.length} (${used.size} mapped)`],
        ['Records', live ? `${fmt(srcRate)}/s${st?.errors ? ` · ${st.errors} errors` : ''}` : 'Vision not open'],
        ['Kept', 'Live values in memory in Vision; the latest record per stream for previews. No history store yet.'],
      ],
      open: { tab: 'sources', sel: { kind: 'source', id: s.id }, label: 'Open source settings' },
    });
    if (s.runsOn === 'agent' && s.agentId) addEdge({ source: `agent:${s.agentId}`, sourceHandle: 'out', target: `src:${s.id}`, targetHandle: 'in', kind: 'use' });
  }

  // ── Mappings: a pipeline node when both ends are open, else one summary line per pair.
  const agg = new Map<string, { source: string; sourceHandle: string; target: string; ids: string[]; rate: number }>();
  for (const m of def.mappings) {
    const s = def.sources.find((x) => x.id === m.source);
    if (!s) continue;
    const targets = typesOf(m.objectType).filter((t) => t.id !== 'alert');
    const srcOpen = isOpen(`src:${s.id}`);
    const fromHandle = srcOpen ? `s:${m.stream}` : 'out';
    const r = rates[m.id] ?? 0;
    const pipeline = srcOpen && targets.length === 1 && isOpen(`dom:${domainOf(targets[0])}`);
    if (pipeline) {
      const t = targets[0];
      const st = report?.pipelines?.[m.id];
      const steps = [m.filter && 'filter', m.computed?.length && `${m.computed.length} calculated`, m.checks?.length && `${m.checks.length} checks`].filter(Boolean).join(' · ');
      step(`pipe:${m.id}`, {
        kind: 'pipeline',
        lane: 'pipelines',
        title: s.streams.find((x) => x.id === m.stream)?.label ?? m.stream,
        sub: `${m.fields.length} fields → ${t.label}${steps ? ` · ${steps}` : ''}`,
        icon: 'flow',
        tone: !live ? 'idle' : st?.errors ? 'warn' : r > 0 ? 'ok' : 'idle',
        badge: live ? rate(r) : undefined,
        inputs: [{ id: 'in' }],
        outputs: [{ id: 'out' }],
        details: [
          ['Stream', `${s.label} › ${m.stream}`],
          ['Twin type', t.label],
          ['Key', m.key.from === 'subject' ? 'message subject' : m.key.from === 'fixed' ? `always ${m.key.id}` : m.key.from === 'identity' ? `registered identifier in ${m.key.path ?? 'the message subject'}${m.onto === 'host' ? ', onto its host' : ''}` : `field ${m.key.path}`],
          ['Mode', m.mode],
          ['Steps', steps || 'map fields only'],
          ...(st ? ([['Since publish', `${st.in} in · ${st.written} written · ${st.filtered} filtered · ${st.dropped} dropped · ${st.errors} errors`]] as [string, string][]) : []),
        ],
        open: { tab: 'pipelines', sel: { kind: 'pipeline', id: m.id }, label: 'Open the pipeline' },
      });
      addEdge({ source: `src:${s.id}`, sourceHandle: fromHandle, target: `pipe:${m.id}`, targetHandle: 'in', kind: 'data', live: r > 0, refs: [m.id] });
      addEdge({ source: `pipe:${m.id}`, sourceHandle: 'out', target: `type:${t.id}`, targetHandle: 'in', kind: 'data', live: r > 0, refs: [m.id] });
      continue;
    }
    for (const t of targets) {
      const target = typeEnd(t);
      const key: string = `${s.id}|${fromHandle}|${target}`;
      const a: { source: string; sourceHandle: string; target: string; ids: string[]; rate: number } = agg.get(key) ?? { source: `src:${s.id}`, sourceHandle: fromHandle, target, ids: [], rate: 0 };
      if (!a.ids.includes(m.id)) (a.ids.push(m.id), (a.rate += r));
      agg.set(key, a);
    }
  }
  for (const a of agg.values())
    addEdge({ source: a.source, sourceHandle: a.sourceHandle, target: a.target, targetHandle: 'in', kind: 'data', live: a.rate > 0, refs: a.ids, label: a.sourceHandle === 'out' || a.ids.length > 1 ? `${a.ids.length} pipeline${a.ids.length === 1 ? '' : 's'}${a.rate > 0 ? ` · ${fmt(a.rate)}/s` : ''}` : undefined });

  // ── Atlas: one node per domain, or a group of twin types when open.
  for (const dom of domains) {
    const types = def.objectTypes.filter((t) => domainOf(t) === dom && t.id !== 'alert');
    const twins = types.reduce((n, t) => n + (counts[t.id] ?? 0), 0);
    const fed = types.filter((t) => def.mappings.some((m) => typesOf(m.objectType).includes(t))).length;
    const id = `dom:${slug(dom)}`;
    const d: StepData = {
      kind: 'domain',
      lane: 'atlas',
      title: dom,
      sub: `${types.length} twin type${types.length === 1 ? '' : 's'} · ${fed} fed`,
      icon: types[0]?.icon ?? 'cube',
      tone: !live ? 'idle' : twins ? 'ok' : 'idle',
      badge: live ? `${twins.toLocaleString()} twins` : undefined,
      inputs: [{ id: 'in' }],
      outputs: [{ id: 'out' }],
      expandable: true,
      expanded: isOpen(`dom:${dom}`),
      toggleKey: `dom:${dom}`,
      details: [
        ['Twin types', types.map((t) => t.label).join(', ')],
        ['Live twins', live ? twins.toLocaleString() : 'Vision not open'],
        ['Fed by a source', `${fed} of ${types.length}`],
      ],
      open: { tab: 'ontology', sel: types[0] ? { kind: 'type', id: types[0].id } : null, label: 'Open twin types' },
    };
    if (d.expanded) {
      nodes.push({ id, type: 'group', position: { x: 0, y: 0 }, data: d, width: laneX('atlas').w, height: 50 + types.length * (TYPE_H + 8) + 6 });
      lanes.atlas.push(d);
      (d as StepData & { _id: string })._id = id;
      types.forEach((t, i) => {
        const n = counts[t.id] ?? 0;
        const traits = (t.interfaces ?? []).length;
        nodes.push({
          id: `type:${t.id}`,
          type: 'step',
          parentId: id,
          position: { x: 10, y: 50 + i * (TYPE_H + 8) },
          width: laneX('atlas').w - 20,
          data: {
            kind: 'type',
            lane: 'atlas',
            title: t.label,
            sub: `${t.properties.length} values${traits ? ` · ${traits} trait${traits === 1 ? '' : 's'}` : ''}`,
            icon: t.icon ?? 'cube',
            tone: !live ? 'idle' : n ? 'ok' : 'idle',
            badge: live && n ? n.toLocaleString() : undefined,
            inputs: [{ id: 'in' }],
            outputs: [{ id: 'out' }],
            details: [
              ['Id', t.id],
              ['Domain', dom],
              ['Values', String(t.properties.length)],
              ['Traits', (t.interfaces ?? []).join(', ') || '—'],
              ['Live twins', live ? n.toLocaleString() : 'Vision not open'],
              ['Shown in 3D', t.render3d ? (t.render3d.kind === 'builtin' ? 'built-in model' : t.render3d.kind) : 'no'],
            ],
            open: { tab: 'ontology', sel: { kind: 'type', id: t.id }, label: 'Open the twin type' },
          } satisfies StepData,
        });
      });
    } else step(id, d);
  }
  // Relations between types (dashed), when both ends are visible and distinct.
  for (const l of def.linkTypes) {
    for (const a of typesOf(l.from))
      for (const b of typesOf(l.to)) {
        if (a.id === 'alert' || b.id === 'alert') continue;
        const s = typeEnd(a);
        const t = typeEnd(b);
        if (s !== t && s.startsWith('type:') && t.startsWith('type:')) addEdge({ source: s, sourceHandle: 'out', target: t, targetHandle: 'in', kind: 'relation', dashed: true, label: l.label, refs: [l.id] });
      }
  }

  // ── Intelligence
  const alertsId = 'alerts';
  const rs = report?.rules ?? {};
  for (const r of def.rules) {
    const st = rs[r.id];
    step(`rule:${r.id}`, {
      kind: 'rule',
      lane: 'intelligence',
      title: r.label,
      sub: r.when,
      icon: 'bell',
      tone: !r.enabled ? 'off' : !live ? 'idle' : st?.active ? (r.severity === 'critical' ? 'alarm' : 'warn') : 'ok',
      badge: live && st ? `${st.watching} watched` : undefined,
      inputs: [{ id: 'in' }],
      outputs: [{ id: 'out' }],
      details: [
        ['Watches', typesOf(r.objectType).map((t) => t.label).join(', ') || r.objectType],
        ['When', `${r.when}${r.forSeconds ? ` for ${r.forSeconds} s` : ''}`],
        ['Severity', r.severity],
        ['Message', r.message],
        ['Enabled', r.enabled ? 'yes' : 'no'],
        ...(st ? ([['Now', `${st.active} active · ${st.opened} opened · ${st.cleared} cleared`]] as [string, string][]) : []),
        ...((r.then ?? []).length ? ([['Then', (r.then ?? []).map((x) => def.actionTypes.find((a) => a.id === x.action)?.label ?? x.action).join(', ')]] as [string, string][]) : []),
        ...(st?.steps ? ([['Next steps', `${st.steps.ran} ran · ${st.steps.failed} failed${st.steps.lastError ? ` (${st.steps.lastError})` : ''}`]] as [string, string][]) : []),
      ],
      open: { tab: 'rules', label: 'Open alert rules' },
    });
    for (const t of typesOf(r.objectType)) addEdge({ source: typeEnd(t), sourceHandle: 'out', target: `rule:${r.id}`, targetHandle: 'in', kind: 'use' });
    addEdge({ source: `rule:${r.id}`, sourceHandle: 'out', target: alertsId, targetHandle: 'in', kind: 'alert' });
  }
  for (const e of def.vaEngines ?? []) {
    const st = report?.video?.stats[e.id];
    step(`engine:${e.id}`, {
      kind: 'engine',
      lane: 'intelligence',
      title: e.label,
      sub: 'AI detections from cameras',
      icon: 'cctv',
      tone: !live ? 'idle' : 'ok',
      inputs: [{ id: 'in' }],
      outputs: [{ id: 'out' }],
      details: [
        ['Reads', def.sources.find((s) => s.id === e.source)?.label ?? e.source],
        ...(st ? ([['Since start', JSON.stringify(st).replace(/[{}"]/g, '').replace(/,/g, ' · ').slice(0, 120)]] as [string, string][]) : []),
      ],
      open: { tab: 'cameras', label: 'Open cameras & AI' },
    });
    addEdge({ source: `src:${e.source}`, sourceHandle: isOpen(`src:${e.source}`) ? `s:${def.sources.find((s) => s.id === e.source)?.streams[0]?.id}` : 'out', target: `engine:${e.id}`, targetHandle: 'in', kind: 'data' });
    addEdge({ source: `engine:${e.id}`, sourceHandle: 'out', target: alertsId, targetHandle: 'in', kind: 'alert' });
  }
  const fences = (def.site?.geofences ?? []).filter((g) => g.enabled);
  if (fences.length) {
    step('geofences', {
      kind: 'geofence',
      lane: 'intelligence',
      title: `Geofences (${fences.length})`,
      sub: fences.map((g) => g.label).join(', '),
      icon: 'target',
      tone: live ? 'ok' : 'idle',
      inputs: [{ id: 'in' }],
      outputs: [{ id: 'out' }],
      details: fences.map((g) => [g.label, `${g.kind}${g.speedLimit ? ` ${g.speedLimit} km/h` : ''} · ${g.severity}`]),
      open: { tab: 'site3d', label: 'Open the site' },
    });
    for (const g of fences) for (const id of g.objectTypes ?? def.objectTypes.filter((t) => t.interfaces?.includes('vehicle')).map((t) => t.id)) {
      const t = typeById.get(id);
      if (t) addEdge({ source: typeEnd(t), sourceHandle: 'out', target: 'geofences', targetHandle: 'in', kind: 'use' });
    }
    addEdge({ source: 'geofences', sourceHandle: 'out', target: alertsId, targetHandle: 'in', kind: 'alert' });
  }
  const openAlerts = counts.alert ?? 0;
  step(alertsId, {
    kind: 'alerts',
    lane: 'intelligence',
    title: 'Alerts',
    sub: 'Opened by rules, AI and geofences; clear when the condition ends',
    icon: 'warning',
    tone: !live ? 'idle' : 'ok',
    badge: live ? `${openAlerts} alert${openAlerts === 1 ? '' : 's'}` : undefined,
    inputs: [{ id: 'in' }],
    outputs: [{ id: 'out' }],
    details: [['Alerts in the twin', live ? String(openAlerts) : 'Vision not open']],
    open: { tab: 'rules', label: 'Open alert rules' },
  });

  // ── Vision
  step('vision', {
    kind: 'vision',
    lane: 'vision',
    title: 'Vision',
    sub: live ? `running v${report!.definitionVersion}` : 'not open',
    icon: 'globe',
    tone: live ? 'ok' : 'off',
    inputs: [
      { id: 'twins', label: '3D scene, cards, data browser' },
      { id: 'kpi', label: `KPI bar (${def.kpis.length})` },
      { id: 'feed', label: 'Alert feed' },
    ],
    outputs: [],
    details: [
      ['Shows', 'The 3D site with every twin, their cards, the data browser, the KPI bar and the alert feed'],
      ['Version', live ? `v${report!.definitionVersion}` : '—'],
    ],
    open: { href: '../', label: 'Open Vision' },
  });
  for (const dom of domains) {
    const types = def.objectTypes.filter((t) => domainOf(t) === dom && t.id !== 'alert');
    const src = `dom:${slug(dom)}`;
    if (types.length) addEdge({ source: src, sourceHandle: 'out', target: 'vision', targetHandle: 'twins', kind: 'use' });
  }
  const kpiTypes = def.kpis.length ? def.objectTypes.filter((t) => def.kpis.some((k) => def.objectTypes.length && t.id === 'site' && k.objectId)) : [];
  for (const t of kpiTypes) addEdge({ source: typeEnd(t), sourceHandle: 'out', target: 'vision', targetHandle: 'kpi', kind: 'use' });
  addEdge({ source: alertsId, sourceHandle: 'out', target: 'vision', targetHandle: 'feed', kind: 'alert' });

  // ── Outputs
  const integ = def.integrations;
  for (const c of integ?.apiClients ?? []) {
    const all = c.scopes.includes('read:*');
    const reads = c.scopes.filter((s) => s.startsWith('read:') && s !== 'read:*').map((s) => s.slice(5));
    step(`api:${c.id}`, {
      kind: 'api',
      lane: 'outputs',
      title: c.label,
      sub: `API · ${all ? 'reads every twin' : `reads ${reads.length} type${reads.length === 1 ? '' : 's'}`}`,
      icon: 'plug',
      tone: 'ok',
      inputs: [{ id: 'in' }],
      outputs: [],
      details: [['Scopes', c.scopes.join(', ')]],
      open: { tab: 'integrations', label: 'Open API, ERP & sharing' },
    });
    for (const id of reads) {
      const t = typeById.get(id);
      if (t) addEdge({ source: typeEnd(t), sourceHandle: 'out', target: `api:${c.id}`, targetHandle: 'in', kind: 'use' });
    }
  }
  for (const w of integ?.webhooks ?? []) {
    step(`hook:${w.id}`, {
      kind: 'webhook',
      lane: 'outputs',
      title: w.label,
      sub: `Webhook · ${w.events.join(', ')}`,
      icon: 'link',
      tone: 'ok',
      inputs: [{ id: 'in' }],
      outputs: [],
      details: [
        ['Events', w.events.join(', ')],
        ['Twin types', (w.objectTypes ?? []).join(', ') || 'all'],
        ...(w.rules?.length ? ([['Alerts from', w.rules.map((r) => def.rules.find((x) => x.id === r)?.label ?? r).join(', ')]] as [string, string][]) : []),
        ['URL', w.url || 'not set yet'],
        ['On', w.enabled ? 'yes' : 'no'],
      ],
      open: { tab: 'integrations', label: 'Open API, ERP & sharing' },
    });
    if (w.events.some((e) => e.startsWith('alert'))) {
      const from = (w.rules ?? []).filter((r) => def.rules.some((x) => x.id === r));
      if (from.length) for (const r of from) addEdge({ source: `rule:${r}`, sourceHandle: 'out', target: `hook:${w.id}`, targetHandle: 'in', kind: 'alert', refs: [r] });
      else addEdge({ source: alertsId, sourceHandle: 'out', target: `hook:${w.id}`, targetHandle: 'in', kind: 'alert' });
    }
    for (const id of w.objectTypes ?? []) {
      const t = typeById.get(id);
      if (t) addEdge({ source: typeEnd(t), sourceHandle: 'out', target: `hook:${w.id}`, targetHandle: 'in', kind: 'use' });
    }
  }
  for (const e of integ?.erpSystems ?? []) {
    const actions = def.actionTypes.filter((a) => a.writeBack?.system === e.id);
    step(`erp:${e.id}`, {
      kind: 'erp',
      lane: 'outputs',
      title: e.label,
      sub: `ERP write-back · ${actions.length} action${actions.length === 1 ? '' : 's'}`,
      icon: 'briefcase',
      tone: 'ok',
      inputs: [{ id: 'in' }],
      outputs: [],
      details: [['Actions', actions.map((a) => a.label).join(', ') || '—']],
      open: { tab: 'integrations', label: 'Open API, ERP & sharing' },
    });
    for (const a of actions) for (const t of typesOf(a.objectType)) addEdge({ source: t.id === 'alert' ? alertsId : typeEnd(t), sourceHandle: 'out', target: `erp:${e.id}`, targetHandle: 'in', kind: 'use', label: a.label });
    // Rules whose alerts send a request here by themselves.
    for (const r of def.rules)
      for (const x of r.then ?? []) {
        const a = actions.find((y) => y.id === x.action);
        if (a) addEdge({ source: `rule:${r.id}`, sourceHandle: 'out', target: `erp:${e.id}`, targetHandle: 'in', kind: 'alert', label: `${a.label} (automatic)`, refs: [a.id] });
      }
  }

  // ── Historian: past values of the twin types connected to it.
  const h = def.historian;
  const hs = report?.historian;
  const kept = (h?.objectTypes ?? []).map((id) => typeById.get(id)).filter((t): t is ObjectTypeDef => !!t);
  const on = !!h?.enabled && kept.length > 0;
  step('historian', {
    kind: 'historian',
    lane: 'outputs',
    title: 'Historian',
    sub: on ? `${kept.length} twin type${kept.length === 1 ? '' : 's'} · every ${h!.everySeconds} s · ${h!.keepHours} h` : 'Past values for trends: connect twin types',
    icon: 'history',
    tone: !on ? 'off' : hs?.error ? 'warn' : live ? 'ok' : 'idle',
    badge: on && live && hs ? `${hs.points.toLocaleString()} values` : undefined,
    inputs: [{ id: 'in' }],
    outputs: [],
    details: [
      ['Keeps', kept.map((t) => t.label).join(', ') || 'nothing yet'],
      ['How often', h ? `one value per property every ${h.everySeconds} s` : '—'],
      ['For', h ? `${h.keepHours} h` : '—'],
      ['Where', 'In the browser running Vision (IndexedDB), saved every minute; a server runtime would use a time-series database'],
      ...(hs && on ? ([['Now', `${hs.objects} twins · ${hs.series} values · ${hs.points.toLocaleString()} points${hs.oldest ? ` since ${new Date(hs.oldest).toLocaleTimeString()}` : ''}`]] as [string, string][]) : []),
      ...(hs?.error ? ([['Problem', hs.error]] as [string, string][]) : []),
    ],
  });
  for (const t of kept) addEdge({ source: typeEnd(t), sourceHandle: 'out', target: 'historian', targetHandle: 'in', kind: 'data', live: on && live, refs: [t.id] });

  // ── Layout: stack each lane top to bottom.
  const laneH: Record<string, number> = {};
  for (const l of LANES) {
    let y = TOP;
    for (const d of lanes[l.id]) {
      const id = (d as StepData & { _id: string })._id;
      if (id === alertsId) continue;
      const n = nodes.find((x) => x.id === id)!;
      n.position = { x: l.x, y };
      n.width = l.w;
      const h = n.type === 'group' ? n.height! : stepHeight(d);
      n.height = h;
      y += h + GAP;
    }
    laneH[l.id] = y;
  }
  // Alerts: its own column right of the rules, level with the middle of them.
  const alertsNode = nodes.find((n) => n.id === alertsId)!;
  const intel = laneX('intelligence');
  alertsNode.width = 220;
  alertsNode.height = stepHeight(alertsNode.data as StepData);
  alertsNode.position = { x: intel.x + intel.w + 70, y: Math.max(TOP, (laneH.intelligence - GAP + TOP) / 2 - alertsNode.height / 2) };
  const height = Math.max(600, ...Object.values(laneH)) + 40;
  // Lanes with nothing in them (no agents, no open pipelines) stay as a thin header.
  for (const l of LANES)
    nodes.unshift({ id: `lane:${l.id}`, type: 'lane', position: { x: l.x - 14, y: 0 }, width: l.w + 28 + (l.id === 'intelligence' ? 290 : 0), height, data: { title: l.title, about: l.about, count: lanes[l.id].length } satisfies LaneData });
  return { nodes, edges };
}

/**
 * Everything on a node's path: what feeds it (upstream, against the lines) and
 * what it feeds (downstream, with them). Relations between types are not
 * flow and are not followed. An open domain counts as on the path when one of
 * its types is.
 */
export function pathOf(g: { nodes: GNode[]; edges: GEdge[] }, id: string): { nodes: Set<string>; edges: Set<string> } {
  const flow = g.edges.filter((e) => e.kind !== 'relation');
  const nodes = new Set([id]);
  const edges = new Set<string>();
  const walk = (start: string, forward: boolean) => {
    const todo = [start];
    const seen = new Set([start]);
    while (todo.length) {
      const n = todo.pop()!;
      for (const e of flow) {
        const from = forward ? e.source : e.target;
        const to = forward ? e.target : e.source;
        if (from !== n) continue;
        edges.add(e.id);
        nodes.add(to);
        if (!seen.has(to)) {
          seen.add(to);
          todo.push(to);
        }
      }
    }
  };
  const parent = new Map(g.nodes.filter((n) => n.parentId).map((n) => [n.id, n.parentId!]));
  // An open domain: the paths of all its types.
  const starts = [id, ...[...parent].filter(([, p]) => p === id).map(([c]) => c)];
  for (const s of starts) {
    nodes.add(s);
    walk(s, true);
    walk(s, false);
  }
  // A type inside an open domain keeps the domain box lit.
  for (const n of [...nodes]) {
    const p = parent.get(n);
    if (p) nodes.add(p);
  }
  return { nodes, edges };
}
