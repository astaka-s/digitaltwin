import type { PackageDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';
import { buildFlow, LANES, type GNode, type LaneId, type StepData, type Tone } from './graph';

/**
 * The flow canvas as rows: every step the canvas can show (with all sources
 * and Atlas domains opened), in canvas order, with what feeds it and what it
 * feeds. The table view and the canvas read the same graph, so they agree.
 */

export const KIND_LABEL: Record<StepData['kind'], string> = {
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

export const TONE_LABEL: Record<Tone, string> = { ok: 'Running', warn: 'Needs a look', alarm: 'Problem', off: 'Off', idle: 'Idle' };

export interface Link {
  id: string;
  title: string;
  /** A relation's name, e.g. "hauls to". */
  label?: string;
  kind: 'data' | 'relation' | 'alert' | 'use';
  live?: boolean;
}

export interface FlowRow {
  id: string;
  lane: LaneId;
  stage: string;
  /** Lane order, then top to bottom as on the canvas. */
  order: number;
  kind: StepData['kind'];
  kindLabel: string;
  title: string;
  sub?: string;
  tone?: Tone;
  status: string;
  badge?: string;
  from: Link[];
  to: Link[];
  details: [string, string][];
  data: StepData;
  /** The source or domain to open on the canvas before this row's node shows. */
  openKey?: string;
}

/** Builds the graph with every source and domain open (opening can reveal more to open). */
export function fullGraph(def: PackageDef, report: RuntimeReport | null, live: boolean, rates: Record<string, number>) {
  let expanded = new Set<string>();
  let g = buildFlow({ def, report, live, rates, expanded });
  for (let i = 0; i < 4; i++) {
    const keys = g.nodes.map((n) => (n.data as StepData).toggleKey).filter((k): k is string => !!k);
    if (keys.every((k) => expanded.has(k))) break;
    expanded = new Set([...expanded, ...keys]);
    g = buildFlow({ def, report, live, rates, expanded });
  }
  return g;
}

export function flowRows(def: PackageDef, report: RuntimeReport | null, live: boolean, rates: Record<string, number>): FlowRow[] {
  const g = fullGraph(def, report, live, rates);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const steps = g.nodes.filter((n) => n.type !== 'lane');
  const title = (id: string) => (byId.get(id)?.data as StepData | undefined)?.title ?? id;
  const absY = (n: GNode): number => n.position.y + (n.parentId ? absY(byId.get(n.parentId)!) : 0);
  const laneIndex = new Map(LANES.map((l, i) => [l.id, i]));
  const links = (ids: { id: string; label?: string; kind: Link['kind']; live?: boolean }[]) => {
    const seen = new Set<string>();
    const out: Link[] = [];
    for (const l of ids) {
      const k = `${l.id}|${l.label ?? ''}|${l.kind}`;
      if (seen.has(k) || l.id.startsWith('lane:')) continue;
      seen.add(k);
      out.push({ id: l.id, title: title(l.id), label: l.kind === 'relation' ? l.label : undefined, kind: l.kind, live: l.live });
    }
    return out;
  };
  return steps
    .map((n) => {
      const d = n.data as StepData;
      const parent = n.parentId ? (byId.get(n.parentId)?.data as StepData | undefined) : undefined;
      return {
        id: n.id,
        lane: d.lane,
        stage: LANES.find((l) => l.id === d.lane)?.title ?? d.lane,
        order: (laneIndex.get(d.lane) ?? 99) * 1e6 + absY(n) + (n.parentId ? 0.5 : 0),
        kind: d.kind,
        kindLabel: KIND_LABEL[d.kind],
        title: d.title,
        sub: d.sub,
        tone: d.tone,
        status: d.tone ? TONE_LABEL[d.tone] : '',
        badge: d.badge,
        from: links(g.edges.filter((e) => e.target === n.id).map((e) => ({ id: e.source, label: e.label, kind: e.kind, live: e.live }))),
        to: links(g.edges.filter((e) => e.source === n.id).map((e) => ({ id: e.target, label: e.label, kind: e.kind, live: e.live }))),
        details: d.details,
        data: d,
        openKey: parent?.toggleKey,
      } satisfies FlowRow;
    })
    .sort((a, b) => a.order - b.order);
}

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const linkText = (ls: Link[]) => ls.map((l) => (l.label ? `${l.title} (${l.label})` : l.title)).join('; ');

export function rowsCsv(rows: FlowRow[]): string {
  const head = ['Stage', 'Kind', 'Name', 'About', 'Status', 'Activity', 'Fed by', 'Feeds', 'Details'];
  const body = rows.map((r) => [r.stage, r.kindLabel, r.title, r.sub ?? '', r.status, r.badge ?? '', linkText(r.from), linkText(r.to), r.details.map(([k, v]) => `${k}: ${v}`).join('; ')]);
  return [head, ...body].map((r) => r.map(cell).join(',')).join('\n');
}
