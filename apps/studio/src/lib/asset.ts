import type { ActionTypeDef, KitDef, KpiDef, LinkTypeDef, ObjectTypeDef, PackageDef, PropertyDef, RuleDef } from '@platform/contracts';
import { propertyKind } from '@platform/runtime';
import { kitsFor } from './register';
import { AREA_ORDER, areaOf, namesIn } from './schema';

/**
 * Everything about one asset type on one page: what it knows (each value with
 * where it comes from and what uses it), what it is connected to, and what
 * watches it. Pure functions of the definitions; the Asset page adds the live
 * values from the running twin.
 */

export type ValueGroup = 'details' | 'readings' | 'calculated';

export const GROUP_LABEL: Record<ValueGroup, string> = { details: 'Details', readings: 'Live readings', calculated: 'Calculated' };
export const GROUP_ABOUT: Record<ValueGroup, string> = {
  details: 'Fixed facts about it: name, model, capacity. Set once, in the register or by a business system.',
  readings: 'Values that change while it works, sent by its systems and devices.',
  calculated: 'Worked out by the twin from its other values.',
};

/** Where a value comes from, in words. */
export interface Origin {
  kind: 'stream' | 'calculated' | 'register' | 'erp' | 'person' | 'platform' | 'none';
  text: string;
  /** For a stream: the source, the stream and the pipeline. */
  source?: string;
  sourceLabel?: string;
  stream?: string;
  streamLabel?: string;
  mapping?: string;
  /** "30 a second", "once a second", "every 5 s". */
  rate?: string;
  /** The record field (or "= expression") it is read from. */
  from?: string;
}

export interface ValueInfo {
  prop: PropertyDef;
  group: ValueGroup;
  origins: Origin[];
  /** For a calculated value: the values it is worked out from. */
  inputs: PropertyDef[];
  /** Calculated values worked out from this one. */
  feeds: PropertyDef[];
  rules: RuleDef[];
  kpis: KpiDef[];
  /** A relation this value names the other end of (e.g. "loader" → Excavator). */
  relation?: { link: LinkTypeDef; to: string; toLabel: string };
  onCard: boolean;
  identifier: boolean;
}

export interface Connection {
  link: LinkTypeDef;
  /** 'out': this type holds the link (e.g. a truck is loaded by an excavator); 'in': another type points here. */
  dir: 'out' | 'in';
  /** The type (or shared set) at the other end. */
  other: string;
  otherLabel: string;
  /** How it reads: "Loaded by → Excavator", "Haul truck → loaded by it". */
  text: string;
}

export interface AssetInfo {
  type: ObjectTypeDef;
  area: string;
  /** Shared sets it has (interfaces), by label. */
  shared: { id: string; label: string }[];
  values: Record<ValueGroup, ValueInfo[]>;
  connections: Connection[];
  kits: KitDef[];
  /** Kits it is a part of (the host types). */
  partOf: { kit: KitDef; slot: string; hosts: string[] }[];
  rules: RuleDef[];
  actions: ActionTypeDef[];
  kpis: KpiDef[];
  /** The sources feeding it, each once, with its streams. */
  sources: { id: string; label: string; streams: { id: string; label: string; rate?: string }[] }[];
}

const SOR_ORIGIN: Record<string, Omit<Origin, 'text'> & { text: string }> = {
  erp: { kind: 'erp', text: 'From the business system (ERP)' },
  person: { kind: 'person', text: 'Entered by people (forms and actions)' },
  static: { kind: 'register', text: 'Set once in the register' },
  platform: { kind: 'platform', text: 'Kept by the platform' },
};

/** Messages per second in words. */
export function rateText(hz: number | undefined): string | undefined {
  if (!hz || hz <= 0) return undefined;
  if (hz >= 2) return `${Math.round(hz)} a second`;
  if (hz >= 0.99) return 'once a second';
  const s = Math.round(1 / hz);
  return s >= 60 && s % 60 === 0 ? `every ${s / 60} min` : `every ${s} s`;
}

const label = (def: PackageDef, id: string) => def.objectTypes.find((t) => t.id === id)?.label ?? def.interfaces.find((i) => i.id === id)?.label ?? id;
/** A rule, action or link on the type itself or on a shared set it has. */
const on = (t: ObjectTypeDef, target: string) => target === t.id || !!t.interfaces?.includes(target);

export function describeAsset(def: PackageDef, typeId: string): AssetInfo | null {
  const t = def.objectTypes.find((x) => x.id === typeId);
  if (!t) return null;
  const ids = t.properties.map((p) => p.id);
  const maps = def.mappings.filter((m) => on(t, m.objectType));
  const rules = def.rules.filter((r) => on(t, r.objectType));
  // KPIs read one object: those of this type (by register, by id, or the type's single object).
  const kpiType = (objectId: string) => def.objects?.find((o) => o.id === objectId)?.type ?? def.objectTypes.find((x) => x.id === objectId.toLowerCase())?.id;
  const kpis = def.kpis.filter((k) => kpiType(k.objectId) === t.id);
  const kpiReads = (k: KpiDef) => new Set([k.property, ...(typeof k.plan === 'string' ? [k.plan] : []), ...namesIn(k.valueExpr ?? '', ids)]);
  const ownLinks = def.linkTypes.filter((l) => on(t, l.from));

  const info = (p: PropertyDef): ValueInfo => {
    const kind = propertyKind(p);
    const group: ValueGroup = kind === 'attribute' ? 'details' : kind === 'telemetry' ? 'readings' : 'calculated';
    const origins: Origin[] = [];
    for (const m of maps) {
      const f = m.fields.find((x) => x.property === p.id);
      if (!f) continue;
      const src = def.sources.find((s) => s.id === m.source);
      const st = src?.streams.find((s) => s.id === m.stream);
      const calc = f.path ? m.computed?.find((c) => c.path === f.path) : undefined;
      origins.push({
        kind: 'stream',
        text: `${src?.label ?? m.source} › ${st?.label ?? m.stream}`,
        source: m.source,
        sourceLabel: src?.label ?? m.source,
        stream: m.stream,
        streamLabel: st?.label ?? m.stream,
        mapping: m.id,
        rate: rateText(st?.rateHz),
        from: calc ? `= ${calc.expr}` : (f.path ?? `= ${JSON.stringify(f.const)}`),
      });
    }
    if (p.derive) origins.unshift({ kind: 'calculated', text: p.inputs?.length ? `Worked out from ${p.inputs.map((i) => t.properties.find((x) => x.id === i)?.label ?? i).join(', ')}` : 'Worked out by the twin' });
    if (!origins.length) {
      const s = p.systemOfRecord ? SOR_ORIGIN[p.systemOfRecord] : undefined;
      origins.push(s ?? (kind === 'attribute' ? { kind: 'register', text: 'Set in the register' } : { kind: 'none', text: 'Nothing sends it yet' }));
    }
    const link = ownLinks.find((l) => l.resolve.by === 'property' && l.resolve.property === p.id);
    return {
      prop: p,
      group,
      origins,
      inputs: (p.inputs ?? []).map((i) => t.properties.find((x) => x.id === i)).filter((x): x is PropertyDef => !!x),
      feeds: t.properties.filter((x) => x.inputs?.includes(p.id)),
      rules: rules.filter((r) => namesIn(r.when, [p.id]).length > 0),
      kpis: kpis.filter((k) => kpiReads(k).has(p.id)),
      relation: link ? { link, to: link.to, toLabel: label(def, link.to) } : undefined,
      onCard: p.cardOrder !== undefined,
      identifier: !!p.identifier,
    };
  };

  const all = t.properties.map(info);
  const values = { details: [], readings: [], calculated: [] } as Record<ValueGroup, ValueInfo[]>;
  for (const v of all) values[v.group].push(v);
  // Card values first (in card order), then the rest as defined.
  for (const g of Object.keys(values) as ValueGroup[]) values[g].sort((a, b) => (a.prop.cardOrder ?? 1e9) - (b.prop.cardOrder ?? 1e9));

  const connections: Connection[] = [
    ...ownLinks.map((l): Connection => ({ link: l, dir: 'out', other: l.to, otherLabel: label(def, l.to), text: `${l.label} → ${label(def, l.to)}` })),
    ...def.linkTypes.filter((l) => on(t, l.to) && !on(t, l.from)).map((l): Connection => ({ link: l, dir: 'in', other: l.from, otherLabel: label(def, l.from), text: `${label(def, l.from)} → ${l.label.toLowerCase()} it` })),
  ];

  const sources = new Map<string, AssetInfo['sources'][number]>();
  for (const m of maps) {
    const src = def.sources.find((s) => s.id === m.source);
    const st = src?.streams.find((s) => s.id === m.stream);
    const e = sources.get(m.source) ?? { id: m.source, label: src?.label ?? m.source, streams: [] };
    if (!e.streams.some((x) => x.id === m.stream)) e.streams.push({ id: m.stream, label: st?.label ?? m.stream, rate: rateText(st?.rateHz) });
    sources.set(m.source, e);
  }

  return {
    type: t,
    area: areaOf(t),
    shared: (t.interfaces ?? []).filter((i) => def.interfaces.some((x) => x.id === i)).map((i) => ({ id: i, label: label(def, i) })),
    values,
    connections,
    kits: kitsFor(def, t.id),
    partOf: (def.kits ?? []).flatMap((k) => k.parts.filter((p) => p.type === t.id).map((p) => ({ kit: k, slot: p.label, hosts: k.appliesTo.map((h) => label(def, h)) }))),
    rules,
    actions: def.actionTypes.filter((a) => on(t, a.objectType)),
    kpis,
    sources: [...sources.values()],
  };
}

/** Types grouped by area, in the Diagram's order (areas with no types left out). */
export function assetAreas(def: PackageDef): { area: string; types: ObjectTypeDef[] }[] {
  const by = new Map<string, ObjectTypeDef[]>();
  for (const t of def.objectTypes) by.set(areaOf(t), [...(by.get(areaOf(t)) ?? []), t]);
  const order = [...AREA_ORDER.filter((a) => by.has(a)), ...[...by.keys()].filter((a) => !AREA_ORDER.includes(a)).sort()];
  return order.map((area) => ({ area, types: by.get(area)! }));
}

/** Does a value match a search ("speed", "heading", "imei")? */
export const valueMatches = (v: ValueInfo, q: string) => `${v.prop.label} ${v.prop.id} ${v.prop.description ?? ''}`.toLowerCase().includes(q);

/** A value as people read it: its own decimals and unit; positions as x, y, z. */
export function fmt(p: PropertyDef, v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return `${v.map((x) => (Math.round(x * 10) / 10).toLocaleString()).join(', ')}${p.unit ? ` ${p.unit}` : ''}`;
  if (typeof v === 'number') {
    const x = p.displayScale ? v * p.displayScale : v;
    const d = p.decimals ?? (Number.isInteger(x) ? 0 : Math.abs(x) < 10 ? 2 : Math.abs(x) < 1000 ? 1 : 0);
    return `${x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}${p.unit ? ` ${p.unit}` : ''}`;
  }
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 80);
  const e = p.enum?.find((x) => x.value === v);
  return `${e?.label ?? String(v)}${p.unit && typeof v !== 'string' ? ` ${p.unit}` : ''}`;
}
