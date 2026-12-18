import type { LinkTypeDef, ObjectTypeDef, PackageDef, PropertyDef, PropertyKind } from '@platform/contracts';

/**
 * Editing the model on the Map: a new kind, a new value, a relation drawn
 * from a value to another kind, and removing any of them together with what
 * cannot stay without it. Pure: each function returns what to change, and
 * removal first says what else goes (so people decide before it happens).
 */

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const camel = (s: string) => s.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^./, (c) => c.toLowerCase());

export type EditResult = { ok: true; apply: (d: PackageDef) => void; done: string; id: string } | { ok: false; reason: string };

/** A new kind of asset in an area, with a name and an area to start from. */
export function newKind(def: PackageDef, label: string, area: string): EditResult {
  const name = label.trim();
  if (!name) return { ok: false, reason: 'Give it a name.' };
  const id = slug(name);
  if (!id) return { ok: false, reason: 'Use letters or digits in the name.' };
  if (def.objectTypes.some((t) => t.id === id)) return { ok: false, reason: `There is already a kind “${name}”.` };
  const t: ObjectTypeDef = {
    id,
    label: name,
    plural: name.endsWith('s') ? name : `${name}s`,
    icon: 'cube',
    category: area.trim() || 'Other',
    titleTemplate: '{name}',
    zoneProperty: 'zone',
    properties: [
      { id: 'name', label: 'Name', type: 'string', kind: 'attribute', systemOfRecord: 'erp' },
      { id: 'zone', label: 'Area', type: 'string', kind: 'attribute', systemOfRecord: 'platform' },
    ],
  };
  return { ok: true, id, done: `Added the kind ${name} to ${t.category}.`, apply: (d) => void d.objectTypes.push(t) };
}

/** A new value of a kind: a detail (attribute), a live reading (telemetry) or a calculated value. */
export function newValue(type: ObjectTypeDef, label: string, kind: PropertyKind): EditResult {
  const name = label.trim();
  if (!name) return { ok: false, reason: 'Give it a name.' };
  let id = camel(name);
  if (!id) return { ok: false, reason: 'Use letters or digits in the name.' };
  if (type.properties.some((p) => p.label.toLowerCase() === name.toLowerCase())) return { ok: false, reason: `${type.label} already has “${name}”.` };
  while (type.properties.some((p) => p.id === id)) id += '2';
  const p: PropertyDef =
    kind === 'attribute'
      ? { id, label: name, type: 'string', kind, systemOfRecord: 'static' }
      : kind === 'telemetry'
        ? // New readings go on the card, last.
          { id, label: name, type: 'number', kind, systemOfRecord: 'sensor', cardOrder: Math.max(0, ...type.properties.map((x) => x.cardOrder ?? 0)) + 1 }
        : { id, label: name, type: 'number', kind, systemOfRecord: 'derived' };
  return {
    ok: true,
    id,
    done: `Added ${name} to ${type.label}.`,
    apply: (d) => void d.objectTypes.find((t) => t.id === type.id)?.properties.push(p),
  };
}

/**
 * A relation from a value that names another object ("Loaded by" holds an
 * excavator's id) to that object's kind. Many objects may point at one.
 */
export function newRelation(def: PackageDef, from: string, prop: string, to: string): EditResult {
  const a = def.objectTypes.find((t) => t.id === from);
  const b = def.objectTypes.find((t) => t.id === to) ?? def.interfaces.find((i) => i.id === to);
  const p = a?.properties.find((x) => x.id === prop);
  if (!a || !b || !p) return { ok: false, reason: 'Drop it on a kind of asset.' };
  if (p.type !== 'string') return { ok: false, reason: `${p.label} is a ${p.type}; a relation needs a value that holds an id (text).` };
  const same = def.linkTypes.find((l) => l.from === from && l.resolve.by === 'property' && l.resolve.property === prop);
  if (same) return { ok: false, reason: `${p.label} already links ${a.label} to ${def.objectTypes.find((t) => t.id === same.to)?.label ?? same.to}. Remove that relation first.` };
  let id = `${from}-${slug(p.label)}`;
  while (def.linkTypes.some((l) => l.id === id)) id += '-2';
  const link: LinkTypeDef = { id, label: p.label, from, to, cardinality: 'many-to-one', resolve: { by: 'property', property: prop } };
  return { ok: true, id, done: `${a.label} › ${p.label} now links to ${b.label}.`, apply: (d) => void d.linkTypes.push(link) };
}

// ───────────────────────── removing ─────────────────────────

export type Target = { kind: 'type'; id: string } | { kind: 'value'; type: string; id: string } | { kind: 'relation'; id: string };

export interface Dependent {
  /** What it is: "Mapping", "Alert rule"… */
  what: string;
  label: string;
  /** removed with it, or changed (loses this part). */
  effect: 'removed' | 'changed';
}

const kpiType = (def: PackageDef, objectId: string) => def.objects?.find((o) => o.id === objectId)?.type ?? (objectId === 'SITE' ? 'site' : undefined);
const mentions = (expr: string, prop: string) => new RegExp(`(^|[^\\w.])${prop.replace(/[^\w]/g, '')}(?![\\w])`).test(expr);

/** What else goes, or changes, when this is removed. */
export function impactOf(def: PackageDef, target: Target): Dependent[] {
  const out: Dependent[] = [];
  const typeLabel = (id: string) => def.objectTypes.find((t) => t.id === id)?.label ?? id;
  if (target.kind === 'relation') return [];
  if (target.kind === 'type') {
    const id = target.id;
    for (const m of def.mappings) if (m.objectType === id) out.push({ what: 'Mapping', label: m.label ?? `${m.stream} → ${typeLabel(id)}`, effect: 'removed' });
    for (const r of def.rules) if (r.objectType === id) out.push({ what: 'Alert rule', label: r.label, effect: 'removed' });
    for (const l of def.linkTypes) if (l.from === id || l.to === id) out.push({ what: 'Relation', label: `${typeLabel(l.from)} › ${l.label} → ${typeLabel(l.to)}`, effect: 'removed' });
    for (const k of def.kpis) if (kpiType(def, k.objectId) === id) out.push({ what: 'KPI', label: k.label, effect: 'removed' });
    for (const a of def.actionTypes) if (a.objectType === id) out.push({ what: 'Action', label: a.label, effect: 'removed' });
    const objs = (def.objects ?? []).filter((o) => o.type === id);
    if (objs.length) out.push({ what: 'Objects', label: `${objs.length} registered: ${objs.slice(0, 4).map((o) => o.id).join(', ')}${objs.length > 4 ? '…' : ''}`, effect: 'removed' });
    for (const k of def.kits ?? []) if (k.appliesTo.includes(id) || k.parts.some((p) => p.type === id)) out.push({ what: 'Kit', label: k.label, effect: 'changed' });
    for (const s of def.operations?.stages ?? []) if (s.members.some((m) => m.type === id)) out.push({ what: 'Operations stage', label: s.label, effect: 'changed' });
    return out;
  }
  const { type, id } = target;
  const t = def.objectTypes.find((x) => x.id === type);
  for (const m of def.mappings) {
    if (m.objectType !== type && !(t?.interfaces ?? []).includes(m.objectType)) continue;
    if (m.fields.some((f) => f.property === id)) out.push({ what: 'Mapping', label: `${m.label ?? `${m.stream} → ${typeLabel(type)}`}: stops writing it`, effect: 'changed' });
  }
  for (const r of def.rules) if (r.objectType === type && mentions(r.when, id)) out.push({ what: 'Alert rule', label: `${r.label} (${r.when})`, effect: 'removed' });
  for (const l of def.linkTypes) if (l.from === type && l.resolve.by === 'property' && l.resolve.property === id) out.push({ what: 'Relation', label: `${typeLabel(l.from)} › ${l.label} → ${typeLabel(l.to)}`, effect: 'removed' });
  for (const k of def.kpis) if (kpiType(def, k.objectId) === type && k.property === id) out.push({ what: 'KPI', label: k.label, effect: 'removed' });
  for (const p of t?.properties ?? []) if (p.inputs?.includes(id)) out.push({ what: 'Calculated value', label: `${p.label}: loses an input`, effect: 'changed' });
  for (const i of def.interfaces) if ((t?.interfaces ?? []).includes(i.id) && i.properties.includes(id)) out.push({ what: 'Shared set', label: `${i.label}: ${t?.label} no longer has all of it`, effect: 'changed' });
  return out;
}

/** Remove it and what cannot stay without it (as `impactOf` lists). */
export function remove(def: PackageDef, target: Target): EditResult {
  if (target.kind === 'relation') {
    const l = def.linkTypes.find((x) => x.id === target.id);
    if (!l) return { ok: false, reason: 'That relation is gone already.' };
    return { ok: true, id: l.id, done: `Removed the relation ${l.label}. The value stays.`, apply: (d) => void (d.linkTypes = d.linkTypes.filter((x) => x.id !== l.id)) };
  }
  if (target.kind === 'type') {
    const t = def.objectTypes.find((x) => x.id === target.id);
    if (!t) return { ok: false, reason: 'That kind is gone already.' };
    const id = t.id;
    return {
      ok: true,
      id,
      done: `Removed ${t.label} and what depended on it.`,
      apply: (d) => {
        d.objectTypes = d.objectTypes.filter((x) => x.id !== id);
        d.mappings = d.mappings.filter((m) => m.objectType !== id);
        d.rules = d.rules.filter((r) => r.objectType !== id);
        d.linkTypes = d.linkTypes.filter((l) => l.from !== id && l.to !== id);
        d.kpis = d.kpis.filter((k) => kpiType(def, k.objectId) !== id);
        d.actionTypes = d.actionTypes.filter((a) => a.objectType !== id);
        if (d.objects) d.objects = d.objects.filter((o) => o.type !== id);
        if (d.kits) d.kits = d.kits.map((k) => ({ ...k, appliesTo: k.appliesTo.filter((x) => x !== id), parts: k.parts.filter((p) => p.type !== id) })).filter((k) => k.appliesTo.length && k.parts.length);
        if (d.operations) d.operations = { ...d.operations, stages: d.operations.stages.map((s) => ({ ...s, members: s.members.filter((m) => m.type !== id) })) };
      },
    };
  }
  const t = def.objectTypes.find((x) => x.id === target.type);
  const p = t?.properties.find((x) => x.id === target.id);
  if (!t || !p) return { ok: false, reason: 'That value is gone already.' };
  const type = t.id;
  const id = p.id;
  return {
    ok: true,
    id,
    done: `Removed ${p.label} from ${t.label}.`,
    apply: (d) => {
      const dt = d.objectTypes.find((x) => x.id === type);
      if (!dt) return;
      dt.properties = dt.properties.filter((x) => x.id !== id).map((x) => (x.inputs?.includes(id) ? { ...x, inputs: x.inputs.filter((i) => i !== id) } : x));
      d.mappings = d.mappings.map((m) => (m.objectType === type || (dt.interfaces ?? []).includes(m.objectType) ? { ...m, fields: m.fields.filter((f) => f.property !== id) } : m));
      d.rules = d.rules.filter((r) => !(r.objectType === type && mentions(r.when, id)));
      d.linkTypes = d.linkTypes.filter((l) => !(l.from === type && l.resolve.by === 'property' && l.resolve.property === id));
      d.kpis = d.kpis.filter((k) => !(kpiType(def, k.objectId) === type && k.property === id));
      for (const o of d.objects ?? []) if (o.type === type && o.attributes && id in o.attributes) delete o.attributes[id];
    },
  };
}
