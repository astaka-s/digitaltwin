import type { FieldDef, MappingDef, ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';
import { norm, toId, toLabel } from '@platform/runtime';

/**
 * Turning a stream into twins: which twin type its records are about, which
 * one (the object id), and which field goes into which property. Shared by
 * the Mapper and the new-object wizard. Pure: no React, no state.
 */

/** Per field: a property id, '__new' (a new property) or '__skip'. */
export type Target = string;
export type Targets = Record<string, Target>;
export const NEW_TYPE = '__new';

/** Where the object id comes from: '__subject', '__fixed' (always one object), '__identity' or '__identity:path' (a registered identifier), or a field path. */
export type KeyChoice = string;

export const IDENTITY = '__identity';

export const keyOf = (k: MappingDef['key'] | undefined): KeyChoice =>
  !k ? '__subject' : k.from === 'subject' ? '__subject' : k.from === 'fixed' ? '__fixed' : k.from === 'identity' ? (k.path ? `${IDENTITY}:${k.path}` : IDENTITY) : k.path;

export const keyDef = (choice: KeyChoice, fixedId: string): MappingDef['key'] =>
  choice === '__subject'
    ? { from: 'subject' }
    : choice === '__fixed'
      ? { from: 'fixed', id: fixedId.trim() }
      : choice === IDENTITY || choice.startsWith(`${IDENTITY}:`)
        ? { from: 'identity', ...(choice.length > IDENTITY.length + 1 ? { path: choice.slice(IDENTITY.length + 1) } : {}) }
        : { from: 'field', path: choice };

/** A twin type id from a name: "Dewatering pump" → "dewatering-pump". */
export function typeIdFor(name: string, taken: { id: string }[]): string {
  let id =
    toId(name)
      .replace(/([A-Z])/g, '-$1')
      .toLowerCase()
      .replace(/^-/, '') || 'object';
  while (taken.some((x) => x.id === id)) id += '-2';
  return id;
}

/** Best guess per field: the existing mapping, a property with the same name, or a new property for a new type. */
/** `addNew`: on an existing type, values with no matching property become new properties (the wizard) instead of being left out (the Mapper). */
export function suggestTargets(fields: FieldDef[], t: ObjectTypeDef | undefined, existing: MappingDef | undefined, key: KeyChoice, idField: string, addNew = false): Targets {
  const out: Targets = {};
  for (const f of fields) {
    const prev = existing?.fields.find((x) => x.path === f.path);
    if (prev) {
      out[f.path] = prev.property;
      continue;
    }
    const n = norm(f.path.split('.').pop()!);
    const match = t?.properties.find((p) => norm(p.id) === n || norm(p.label) === n);
    // The id field is the object's id already; internal fields (_topic) are skipped.
    // Bookkeeping fields (record time, polling interval) are not kept on a new type unless chosen.
    const bookkeeping = /^(time|timestamp|ts|interval|_.*)$/i.test(f.path.split('.').pop()!);
    out[f.path] = match ? match.id : t && !addNew ? '__skip' : f.path === key || f.path === idField || bookkeeping ? '__skip' : '__new';
  }
  return out;
}

export interface MappingPlan {
  source: string;
  stream: string;
  fields: FieldDef[];
  /** An existing twin type id, or NEW_TYPE. */
  typeId: string;
  /** Name of the new twin type (when typeId is NEW_TYPE). */
  newType?: string;
  /** Icon and category of a new twin type. */
  icon?: string;
  category?: string;
  key: MappingDef['key'];
  mode: MappingDef['mode'];
  targets: Targets;
  /** The mapping being changed, if any. */
  existing?: MappingDef;
}

/** Apply a mapping plan to a definition (in place). Returns the twin type and mapping ids. */
export function applyMapping(d: PackageDef, plan: MappingPlan): { typeId: string; mappingId: string; newProps: string[] } {
  let t = d.objectTypes.find((x) => x.id === plan.typeId);
  if (!t) {
    const name = plan.newType?.trim() || 'New object';
    t = { id: typeIdFor(name, d.objectTypes), label: name, plural: `${name}s`, icon: plan.icon ?? 'cube', titleTemplate: `${name} {id}`, properties: [], render3d: { kind: 'none' }, ...(plan.category ? { category: plan.category } : {}) } satisfies ObjectTypeDef;
    d.objectTypes.push(t);
  }
  let order = Math.max(0, ...t.properties.map((p) => p.cardOrder ?? 0));
  const fields: MappingDef['fields'] = [];
  const newProps: string[] = [];
  for (const f of plan.fields) {
    const tg = plan.targets[f.path];
    if (!tg || tg === '__skip') continue;
    let pid = tg;
    if (tg === '__new') {
      pid = toId(f.path.split('.').pop()!);
      while (t.properties.some((p) => p.id === pid)) pid += '2';
      const p: PropertyDef = { id: pid, label: toLabel(f.path), type: f.type, systemOfRecord: 'sensor', ...(f.unit ? { unit: f.unit } : {}) };
      if (['number', 'integer', 'string', 'boolean', 'enum', 'timestamp'].includes(f.type)) p.cardOrder = ++order;
      t.properties.push(p);
      newProps.push(pid);
    }
    const prev = plan.existing?.fields.find((x) => x.property === pid && x.path === f.path);
    fields.push(prev ?? { property: pid, path: f.path });
  }
  const m: MappingDef = {
    ...(plan.existing?.objectType === t.id ? plan.existing : {}),
    id: plan.existing?.objectType === t.id ? plan.existing.id : `${plan.source}.${plan.stream}.${t.id}`,
    source: plan.source,
    stream: plan.stream,
    objectType: t.id,
    key: plan.key,
    mode: plan.mode,
    fields,
  };
  d.mappings = [...d.mappings.filter((x) => !(x.source === m.source && x.stream === m.stream && x.objectType === m.objectType)), m];
  return { typeId: t.id, mappingId: m.id, newProps };
}
