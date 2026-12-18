import type { ObjectTypeDef, OperationFigure, OperationFlowDef, OperationsDef, OperationStageDef, PackageDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';

/**
 * Editing the operation's chain (Atlas › Operations): stages in order, what
 * works in each, their figures, and what moves from one stage to the next.
 * Each function takes the chain and returns a new one; the Studio puts it in
 * the draft. A flow always goes to the stage after it (or off the site after
 * the last), so reordering or removing a stage keeps the flows in step.
 */

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const EMPTY: OperationsDef = { stages: [], flows: [] };

/** Flows follow the stage order: one per stage at most, each to the next stage. */
export function normalize(ops: OperationsDef): OperationsDef {
  const order = ops.stages.map((s) => s.id);
  const seen = new Set<string>();
  const flows: OperationFlowDef[] = [];
  for (const f of ops.flows) {
    const i = order.indexOf(f.from);
    if (i < 0 || seen.has(f.from)) continue;
    seen.add(f.from);
    const { to: _to, ...rest } = f;
    flows.push(i + 1 < order.length ? { ...rest, to: order[i + 1] } : rest);
  }
  flows.sort((a, b) => order.indexOf(a.from) - order.indexOf(b.from));
  return { stages: ops.stages, flows };
}

/** A new stage, after `afterId` (or at the end). */
export function addStage(ops: OperationsDef | undefined, label: string, afterId?: string): { ops: OperationsDef; id: string } | { error: string } {
  const o = ops ?? EMPTY;
  const name = label.trim();
  if (!name) return { error: 'Give the stage a name.' };
  if (o.stages.some((s) => s.label.toLowerCase() === name.toLowerCase())) return { error: `There is already a stage “${name}”.` };
  const base = slug(name) || 'stage';
  let id = base;
  for (let n = 2; o.stages.some((s) => s.id === id); n++) id = `${base}-${n}`;
  const stage: OperationStageDef = { id, label: name, members: [] };
  const at = afterId ? o.stages.findIndex((s) => s.id === afterId) + 1 : o.stages.length;
  const stages = [...o.stages];
  stages.splice(at > 0 ? at : stages.length, 0, stage);
  return { ops: normalize({ stages, flows: o.flows }), id };
}

export function updateStage(ops: OperationsDef, id: string, patch: Partial<Pick<OperationStageDef, 'label' | 'description'>>): OperationsDef {
  return {
    ...ops,
    stages: ops.stages.map((s) => {
      if (s.id !== id) return s;
      const next = { ...s, ...patch };
      if (!next.description?.trim()) delete next.description;
      return next;
    }),
  };
}

export function moveStage(ops: OperationsDef, id: string, by: -1 | 1): OperationsDef {
  const i = ops.stages.findIndex((s) => s.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ops.stages.length) return ops;
  const stages = [...ops.stages];
  [stages[i], stages[j]] = [stages[j], stages[i]];
  return normalize({ stages, flows: ops.flows });
}

/** What goes with a stage: its flow on, and the flow into it (which then goes to the stage after). */
export function removeStage(ops: OperationsDef, id: string): OperationsDef {
  return normalize({ stages: ops.stages.filter((s) => s.id !== id), flows: ops.flows.filter((f) => f.from !== id) });
}

const onStage = (ops: OperationsDef, id: string, fn: (s: OperationStageDef) => OperationStageDef): OperationsDef => ({ ...ops, stages: ops.stages.map((s) => (s.id === id ? fn(s) : s)) });

/** What works in a stage: every object of a type, or only those whose area matches. */
export function addMember(ops: OperationsDef, stageId: string, type: string, areaMatches?: string): OperationsDef {
  const where = areaMatches?.trim() ? { property: 'zone', matches: areaMatches.trim() } : undefined;
  return onStage(ops, stageId, (s) => (s.members.some((m) => m.type === type && (m.where?.matches ?? '') === (where?.matches ?? '')) ? s : { ...s, members: [...s.members, where ? { type, where } : { type }] }));
}

export function setMemberArea(ops: OperationsDef, stageId: string, index: number, areaMatches: string): OperationsDef {
  return onStage(ops, stageId, (s) => ({
    ...s,
    members: s.members.map((m, i) => (i !== index ? m : areaMatches.trim() ? { type: m.type, where: { property: m.where?.property ?? 'zone', matches: areaMatches } } : { type: m.type })),
  }));
}

export function removeMember(ops: OperationsDef, stageId: string, index: number): OperationsDef {
  return onStage(ops, stageId, (s) => ({ ...s, members: s.members.filter((_, i) => i !== index) }));
}

export function addFigure(ops: OperationsDef, stageId: string, f: OperationFigure): OperationsDef {
  return onStage(ops, stageId, (s) => (s.figures?.some((x) => x.objectId === f.objectId && x.property === f.property) ? s : { ...s, figures: [...(s.figures ?? []), f] }));
}

export function removeFigure(ops: OperationsDef, stageId: string, index: number): OperationsDef {
  return onStage(ops, stageId, (s) => {
    const figures = (s.figures ?? []).filter((_, i) => i !== index);
    const { figures: _f, ...rest } = s;
    return figures.length ? { ...rest, figures } : rest;
  });
}

/** What moves on from a stage; null takes the flow away. */
export function setFlow(ops: OperationsDef, from: string, flow: Omit<OperationFlowDef, 'from' | 'to'> | null): OperationsDef {
  const others = ops.flows.filter((f) => f.from !== from);
  if (!flow) return normalize({ ...ops, flows: others });
  const f: OperationFlowDef = { from, label: flow.label };
  if (flow.rate) f.rate = flow.rate;
  if (flow.total) f.total = flow.total;
  if (flow.carriedBy?.length) f.carriedBy = flow.carriedBy;
  return normalize({ ...ops, flows: [...others, f] });
}

// ───────────────────────── choosing a figure ─────────────────────────

/** The kind of an object: from the running twin, the register, or SITE. */
export function typeOfObject(def: PackageDef, report: RuntimeReport | null, id: string): ObjectTypeDef | undefined {
  const tid =
    report?.objects?.[id]?.type ??
    Object.entries(report?.samples ?? {}).find(([, s]) => s.id === id)?.[0] ??
    Object.entries(report?.ids ?? {}).find(([, ids]) => ids.includes(id))?.[0] ??
    def.objects?.find((o) => o.id === id)?.type ??
    (id === 'SITE' ? 'site' : undefined);
  return def.objectTypes.find((t) => t.id === tid);
}

/** Objects a figure can be read from: the site first, then every object the twin or the register knows. */
export function figureObjects(def: PackageDef, report: RuntimeReport | null): { id: string; type: string }[] {
  const out = new Map<string, string>();
  if (def.objectTypes.some((t) => t.id === 'site')) out.set('SITE', 'site');
  for (const [type, ids] of Object.entries(report?.ids ?? {})) for (const id of ids) if (!out.has(id)) out.set(id, type);
  for (const o of def.objects ?? []) if (!out.has(o.id)) out.set(o.id, o.type);
  return [...out].map(([id, type]) => ({ id, type }));
}

/** Values worth showing as a figure: numbers and short text, not positions or lists. */
export function figureValues(t: ObjectTypeDef | undefined) {
  return (t?.properties ?? []).filter((p) => p.type === 'number' || p.type === 'string' || p.type === 'boolean');
}

// ───────────────────────── checks ─────────────────────────

/** Problems in the chain, as plain sentences (used by the Check step). */
export function checkOperations(def: PackageDef): { where: string; message: string; level: 'error' | 'warning' }[] {
  const ops = def.operations;
  if (!ops) return [];
  const out: { where: string; message: string; level: 'error' | 'warning' }[] = [];
  const types = new Set(def.objectTypes.map((t) => t.id));
  const ids = new Set<string>();
  const figure = (where: string, f: OperationFigure | undefined, what: string) => {
    if (!f) return;
    const t = f.objectId === 'SITE' ? def.objectTypes.find((x) => x.id === 'site') : undefined;
    if (t && !t.properties.some((p) => p.id === f.property)) out.push({ level: 'warning', where, message: `${what} reads ${f.property}, which the site does not have.` });
  };
  for (const s of ops.stages) {
    const where = `Operations stage ${s.label || s.id}`;
    if (ids.has(s.id)) out.push({ level: 'error', where, message: `Two stages share the id "${s.id}".` });
    ids.add(s.id);
    if (!s.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
    if (!s.members.length) out.push({ level: 'warning', where, message: 'Nothing works here yet: add what works in this stage.' });
    for (const m of s.members) {
      if (!types.has(m.type)) out.push({ level: 'warning', where, message: `Lists “${m.type}”, which is not a twin type.` });
      if (m.where) {
        try {
          new RegExp(m.where.matches, 'i');
        } catch {
          out.push({ level: 'error', where, message: `“${m.where.matches}” is not a pattern the twin can match.` });
        }
      }
    }
    for (const f of s.figures ?? []) figure(where, f, 'A figure');
  }
  for (const f of ops.flows) {
    const where = `Operations flow from ${ops.stages.find((s) => s.id === f.from)?.label ?? f.from}`;
    if (!ids.has(f.from)) out.push({ level: 'warning', where, message: `Starts at a stage that is not in the chain.` });
    if (!f.label.trim()) out.push({ level: 'warning', where, message: 'Say what moves.' });
    figure(where, f.rate, 'Its rate');
    figure(where, f.total, 'Its total');
    for (const c of f.carriedBy ?? []) if (!types.has(c)) out.push({ level: 'warning', where, message: `Carried by “${c}”, which is not a twin type.` });
  }
  return out;
}
