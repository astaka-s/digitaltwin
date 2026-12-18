import type { Level, LinkTypeDef, ObjectTypeDef, PackageDef, RelationKind } from '@platform/contracts';
import { Relations, type RuntimeReport } from '@platform/runtime';
import { partTree, type PartNode } from './register';

/**
 * One object and everything around it: what it is installed in and its parts
 * (the register), what it points to and what points at it (relations read
 * from values, e.g. a truck's "Loaded by", and relations in the register),
 * its open alerts, and, when it is down, the object that caused it.
 */

export interface GNode {
  id: string;
  type: string;
  typeLabel: string;
  icon: string;
  level: Level | null;
  status?: string;
  alerts: number;
  /** The running twin holds it. */
  live: boolean;
}

export interface GOut {
  label: string;
  node: GNode;
  /** Read from a value (live), or set in the register. */
  from: 'value' | 'register';
}

export interface GIn {
  label: string;
  /** "Haul trucks", the kind of the objects pointing here. */
  typeLabel: string;
  nodes: GNode[];
  from: 'value' | 'register';
}

export interface GPart {
  node: GNode;
  how: 'installed-in' | 'runs-on';
  children: GPart[];
}

export interface ObjectGraph {
  center: GNode;
  /** What it sits in, nearest first. */
  hosts: GNode[];
  parts: GPart[];
  out: GOut[];
  in: GIn[];
  alerts: { title: string; level: Level }[];
  /** Down: the objects that caused it, from the running twin. */
  cause: GNode[];
  down: boolean;
  /** Whether "what points at it" could be read (needs a running twin that reports values). */
  inKnown: boolean;
}

const REG_OUT: Partial<Record<RelationKind, string>> = { 'depends-on': 'Depends on', 'operated-by': 'Operated by', 'assigned-to': 'Assigned to', 'in-place': 'Is in', about: 'About' };
const REG_IN: Partial<Record<RelationKind, string>> = { 'depends-on': 'Needed by', 'operated-by': 'Operates', 'assigned-to': 'Has assigned', 'in-place': 'Holds', about: 'Is about it' };
const SEVERITY: Record<string, Level> = { critical: 'alarm', warning: 'warn', info: 'ok' };
const RANK: Record<Level, number> = { ok: 0, warn: 1, alarm: 2 };

/** A type, or a shared set the type has, matches a link end. */
const fits = (t: ObjectTypeDef | undefined, end: string) => !!t && (t.id === end || (t.interfaces ?? []).includes(end));

export function describeObjectGraph(def: PackageDef, report: RuntimeReport | null, id: string, typeHint?: string): ObjectGraph | null {
  const rel = new Relations(def);
  const types = new Map(def.objectTypes.map((t) => [t.id, t]));
  const typeOfId = new Map<string, string>();
  for (const [t, ids] of Object.entries(report?.ids ?? {})) for (const x of ids) typeOfId.set(x, t);
  for (const o of def.objects ?? []) if (!typeOfId.has(o.id)) typeOfId.set(o.id, o.type);
  const centerType = typeOfId.get(id) ?? report?.objects?.[id]?.type ?? typeHint;
  if (!centerType) return null;
  const alertsOn = new Map<string, { title: string; level: Level }[]>();
  for (const a of report?.openAlerts ?? []) if (a.entityId) alertsOn.set(a.entityId, [...(alertsOn.get(a.entityId) ?? []), { title: a.title ?? 'Open alert', level: SEVERITY[a.severity ?? ''] ?? 'warn' }]);

  const node = (x: string, typeHint?: string): GNode => {
    const type = typeOfId.get(x) ?? typeHint ?? '';
    const t = types.get(type);
    const g = report?.glance?.[type]?.[x];
    const al = alertsOn.get(x) ?? [];
    let level: Level | null = g?.level ?? null;
    for (const a of al) if (!level || RANK[a.level] > RANK[level]) level = a.level;
    return { id: x, type, typeLabel: t?.label ?? type, icon: t?.icon ?? 'cube', level, status: g?.status, alerts: al.length, live: !!report?.ids?.[type]?.includes(x) };
  };
  const center = node(id, centerType);
  const ct = types.get(centerType);

  // Out: values that name another object (live, or set in the register), then the register's own relations.
  const valueOf = (prop: string) => {
    const g = report?.glance?.[centerType]?.[id]?.refs?.[prop];
    const w = report?.objects?.[id]?.props[prop];
    const r = def.objects?.find((o) => o.id === id)?.attributes?.[prop];
    const v = g ?? w ?? r;
    return typeof v === 'string' && v ? v : undefined;
  };
  const propLinks = def.linkTypes.filter((l): l is LinkTypeDef & { resolve: { by: 'property'; property: string } } => l.resolve.by === 'property');
  const out: GOut[] = [];
  for (const l of propLinks) {
    if (!fits(ct, l.from)) continue;
    const v = valueOf(l.resolve.property);
    if (v && v !== id && !out.some((o) => o.node.id === v && o.label === l.label)) out.push({ label: l.label, node: node(v, types.has(l.to) ? l.to : undefined), from: 'value' });
  }
  for (const e of rel.links(id)) if (REG_OUT[e.kind] && !out.some((o) => o.node.id === e.to)) out.push({ label: REG_OUT[e.kind]!, node: node(e.to), from: 'register' });

  // In: every object whose value names this one, grouped by relation; then the register.
  const inn: GIn[] = [];
  const glance = report?.glance ?? {};
  const inKnown = Object.values(glance).some((byId) => Object.values(byId).some((g) => g.refs));
  for (const l of propLinks) {
    if (!fits(ct, l.to)) continue;
    const ids: { id: string; type: string }[] = [];
    for (const [type, byId] of Object.entries(glance)) {
      if (!fits(types.get(type), l.from)) continue;
      for (const [x, g] of Object.entries(byId)) if (x !== id && g.refs?.[l.resolve.property] === id) ids.push({ id: x, type });
    }
    for (const [type, group] of groupBy(ids)) inn.push({ label: l.label, typeLabel: types.get(type)?.plural ?? type, nodes: worstFirst(group.map((x) => node(x.id, type))), from: 'value' });
  }
  const regIn = rel.linksTo(id).filter((e) => REG_IN[e.kind]);
  for (const kind of [...new Set(regIn.map((e) => e.kind))]) {
    const es = regIn.filter((e) => e.kind === kind);
    for (const [type, group] of groupBy(es.map((e) => ({ id: e.from, type: typeOfId.get(e.from) ?? '' })))) inn.push({ label: REG_IN[kind]!, typeLabel: types.get(type)?.plural ?? type, nodes: group.map((x) => node(x.id, type)), from: 'register' });
  }

  // Hosts, nearest first; parts as a tree.
  const hosts: GNode[] = [];
  // Software runs on a device; a device is installed in an asset.
  const up = (x: string) => rel.hostOf(x) ?? rel.links(x, 'runs-on')[0]?.to;
  for (let h = up(id), guard = 0; h && guard < 8; h = up(h), guard++) hosts.push(node(h));
  const toPart = (n: PartNode): GPart => ({ node: node(n.id, n.type), how: n.how, children: n.children.map(toPart) });

  const w = report?.objects?.[id];
  return {
    center,
    hosts,
    parts: partTree(rel, id).map(toPart),
    out,
    in: inn,
    alerts: alertsOn.get(id) ?? [],
    cause: w?.health === 'down' ? (w.cause ?? []).filter((x) => x !== id).map((x) => node(x)) : [],
    down: w?.health === 'down',
    inKnown,
  };
}

/** Those that need attention first, then by id. */
const worstFirst = (ns: GNode[]) => ns.sort((a, b) => (b.level ? RANK[b.level] : -1) - (a.level ? RANK[a.level] : -1) || a.id.localeCompare(b.id, undefined, { numeric: true }));

function groupBy(xs: { id: string; type: string }[]): [string, { id: string; type: string }[]][] {
  const m = new Map<string, { id: string; type: string }[]>();
  for (const x of xs) m.set(x.type, [...(m.get(x.type) ?? []), x]);
  return [...m.entries()];
}
