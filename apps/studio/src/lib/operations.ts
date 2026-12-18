import type { Level, ObjectTypeDef, OperationFigure, PackageDef, PropertyDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';
import { areaOf, AREA_ORDER } from './schema';

/**
 * Atlas › Operations: the operation's stages in order with what works in each,
 * and what moves between them. The chain comes from the definition
 * (`operations`); live counts, levels and figures from the running twin.
 */

export interface FigureView {
  objectId: string;
  property: string;
  label: string;
  prop?: PropertyDef;
  value: unknown;
}

export interface Attention {
  id: string;
  type: string;
  level: Level;
  why: string;
}

export interface MemberView {
  type: ObjectTypeDef;
  /** Only objects matching this, e.g. "where Area matches pit". */
  where?: string;
  /** The objects in this stage now; null when no running twin says. */
  ids: string[] | null;
  levels: Record<Level, number>;
}

export interface StageView {
  id: string;
  label: string;
  description?: string;
  members: MemberView[];
  figures: FigureView[];
  attention: Attention[];
  /** Objects in the stage now (null without a running twin). */
  objects: number | null;
  level: Level | null;
}

export interface FlowView {
  from: string;
  to?: string;
  label: string;
  rate?: FigureView;
  total?: FigureView;
  carriedBy: { type: ObjectTypeDef; moving: number | null }[];
}

export interface OperationsView {
  stages: StageView[];
  flows: FlowView[];
  /** Types that work on the site but are not in any stage, by area. */
  elsewhere: { area: string; types: { type: ObjectTypeDef; count: number | null }[] }[];
  /** Object ids the figures are read from (to ask the twin for them). */
  figureObjects: string[];
}

const RANK: Record<Level, number> = { ok: 0, warn: 1, alarm: 2 };
const worse = (a: Level | null, b: Level | null): Level | null => (!a ? b : !b ? a : RANK[b] > RANK[a] ? b : a);
const SEVERITY: Record<string, Level> = { critical: 'alarm', warning: 'warn', info: 'ok' };

/** Types that are not equipment people would look for in the chain. */
const NOT_WORK = new Set(['site', 'alert']);

function pattern(src: string): RegExp | null {
  try {
    return new RegExp(src, 'i');
  } catch {
    return null;
  }
}

/** A figure's value from the running twin: the watched object first, then the type's sample. */
export function readFigure(def: PackageDef, report: RuntimeReport | null, f: OperationFigure): FigureView {
  const w = report?.objects?.[f.objectId];
  const sample = Object.values(report?.samples ?? {}).find((s) => s.id === f.objectId);
  const typeId = w?.type ?? Object.entries(report?.samples ?? {}).find(([, s]) => s.id === f.objectId)?.[0] ?? def.objects?.find((o) => o.id === f.objectId)?.type ?? (f.objectId === 'SITE' ? 'site' : undefined);
  const prop = def.objectTypes.find((t) => t.id === typeId)?.properties.find((p) => p.id === f.property);
  const value = w?.props[f.property] ?? w?.calc[f.property] ?? sample?.props[f.property] ?? sample?.calc?.[f.property];
  return { objectId: f.objectId, property: f.property, label: f.label ?? prop?.label ?? f.property, prop, value };
}

export function describeOperations(def: PackageDef, report: RuntimeReport | null): OperationsView | null {
  const ops = def.operations;
  if (!ops?.stages.length) return null;
  const types = new Map(def.objectTypes.map((t) => [t.id, t]));
  const glance = report?.glance;
  const alertsOn = new Map<string, { level: Level; title: string }>();
  for (const a of report?.openAlerts ?? []) {
    if (!a.entityId) continue;
    const level = SEVERITY[a.severity ?? ''] ?? 'warn';
    const had = alertsOn.get(a.entityId);
    if (!had || RANK[level] > RANK[had.level]) alertsOn.set(a.entityId, { level, title: a.title ?? 'Open alert' });
  }
  // An object belongs to the first stage that takes it.
  const placed = new Set<string>();
  const inChain = new Set<string>();

  const stages: StageView[] = ops.stages.map((s) => {
    const members: MemberView[] = [];
    const attention: Attention[] = [];
    let objects: number | null = report ? 0 : null;
    let level: Level | null = null;
    for (const m of s.members) {
      const type = types.get(m.type);
      if (!type) continue;
      inChain.add(type.id);
      const levels: Record<Level, number> = { ok: 0, warn: 0, alarm: 0 };
      const all = report?.ids?.[type.id];
      let ids: string[] | null = null;
      if (all) {
        const re = m.where ? pattern(m.where.matches) : null;
        const g = glance?.[type.id];
        ids = all.filter((id) => {
          if (placed.has(id)) return false;
          if (!m.where) return true;
          // Without per-object values the twin cannot say where it is.
          const v = m.where.property === 'zone' ? g?.[id]?.zone : undefined;
          return !!re && typeof v === 'string' && re.test(v);
        });
        for (const id of ids) {
          placed.add(id);
          const gl = g?.[id];
          const al = alertsOn.get(id);
          const l = worse(gl?.level ?? null, al?.level ?? null);
          if (l) levels[l]++;
          if (l && l !== 'ok') attention.push({ id, type: type.id, level: l, why: al && (!gl?.level || RANK[al.level] >= RANK[gl.level]) ? al.title : (gl?.why ?? gl?.status ?? 'Needs attention') });
          level = worse(level, l ?? 'ok');
        }
        objects = (objects ?? 0) + ids.length;
      }
      const prop = m.where && type.properties.find((p) => p.id === m.where!.property);
      members.push({ type, where: m.where ? `${prop?.label ?? m.where.property} matches “${m.where.matches.replace(/^\^/, '')}”` : undefined, ids, levels });
    }
    attention.sort((a, b) => RANK[b.level] - RANK[a.level] || a.id.localeCompare(b.id));
    return { id: s.id, label: s.label, description: s.description, members, figures: (s.figures ?? []).map((f) => readFigure(def, report, f)), attention, objects, level };
  });

  const moving = (typeId: string, from: string, to?: string) => {
    if (!report?.ids?.[typeId]) return null;
    const ids = new Set([from, to].flatMap((sid) => stages.find((s) => s.id === sid)?.members.filter((m) => m.type.id === typeId).flatMap((m) => m.ids ?? []) ?? []));
    return ids.size;
  };
  const flows: FlowView[] = ops.flows.map((f) => ({
    from: f.from,
    to: f.to,
    label: f.label,
    rate: f.rate && readFigure(def, report, f.rate),
    total: f.total && readFigure(def, report, f.total),
    carriedBy: (f.carriedBy ?? []).flatMap((id) => {
      const type = types.get(id);
      return type ? [{ type, moving: moving(id, f.from, f.to) }] : [];
    }),
  }));

  const rest = def.objectTypes.filter((t) => !inChain.has(t.id) && !NOT_WORK.has(t.id) && (report ? (report.counts[t.id] ?? 0) > 0 : (def.objects ?? []).some((o) => o.type === t.id)));
  const byArea = new Map<string, { type: ObjectTypeDef; count: number | null }[]>();
  for (const t of rest) {
    const a = areaOf(t);
    byArea.set(a, [...(byArea.get(a) ?? []), { type: t, count: report ? (report.counts[t.id] ?? 0) : null }]);
  }
  const elsewhere = [...byArea.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([area, ts]) => ({ area, types: ts }));
  const figureObjects = [...new Set([...ops.stages.flatMap((s) => (s.figures ?? []).map((f) => f.objectId)), ...ops.flows.flatMap((f) => [f.rate?.objectId, f.total?.objectId].filter((x): x is string => !!x))])];
  return { stages, flows, elsewhere, figureObjects };
}

const order = (area: string) => {
  const i = AREA_ORDER.indexOf(area);
  return i < 0 ? 99 : i;
};
