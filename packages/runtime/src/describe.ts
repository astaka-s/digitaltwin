import type { Level, ObjectRecord, ObjectTypeDef, PropertyDef } from '@platform/contracts';

/** A function from the package: derived values and status levels. */
export type PackageFunction = (o: ObjectRecord, ctx: FunctionContext) => unknown;

export interface FunctionContext {
  get(id: string): ObjectRecord | undefined;
  list(type: string): readonly ObjectRecord[];
  time: number;
}

export interface CardMetric {
  id: string;
  label: string;
  value: string;
  unit?: string;
  /** 0–1 when the property is shown as a bar. */
  bar?: number;
  level?: Level;
}

/** What any app needs to show an object: title, kind, status and formatted metrics. */
export interface ObjectCard {
  id: string;
  type: string;
  typeLabel: string;
  title: string;
  kind: string;
  zone: string;
  health: number;
  /** Whether the type has a health value (else health is a placeholder 100). */
  hasHealth: boolean;
  status: string;
  statusLevel?: Level;
  metrics: CardMetric[];
  latLon?: { lat: number; lon: number };
}

const fmt = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

export function readProperty(o: ObjectRecord, p: PropertyDef, fns: Record<string, PackageFunction>, ctx: FunctionContext): unknown {
  if (p.derive) return fns[p.derive]?.(o, ctx);
  return o.props[p.id];
}

export function levelOf(o: ObjectRecord, p: PropertyDef, v: unknown, fns: Record<string, PackageFunction>, ctx: FunctionContext): Level | undefined {
  if (p.levelFn) return fns[p.levelFn]?.(o, ctx) as Level | undefined;
  if (p.enum) return p.enum.find((e) => e.value === v)?.level;
  if (p.thresholds && typeof v === 'number') {
    const { warn, alarm, direction } = p.thresholds;
    if (direction === 'below') return v < alarm ? 'alarm' : v < warn ? 'warn' : 'ok';
    return v > alarm ? 'alarm' : v > warn ? 'warn' : 'ok';
  }
  return undefined;
}

export function formatValue(p: PropertyDef, v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (p.enum) return p.enum.find((e) => e.value === v)?.label ?? String(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return fmt(v * (p.displayScale ?? 1), p.decimals ?? 0);
  return String(v);
}

function fill(template: string, o: ObjectRecord) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k === 'id' ? o.id : String(o.props[k] ?? '')));
}

export function describeObject(o: ObjectRecord, t: ObjectTypeDef, fns: Record<string, PackageFunction>, ctx: FunctionContext): ObjectCard {
  const byId = new Map(t.properties.map((p) => [p.id, p]));
  const read = (id?: string) => {
    const p = id ? byId.get(id) : undefined;
    return p ? readProperty(o, p, fns, ctx) : undefined;
  };
  const statusProp = t.statusProperty ? byId.get(t.statusProperty) : undefined;
  const statusRaw = read(t.statusProperty);
  const metrics: CardMetric[] = t.properties
    .filter((p) => p.cardOrder !== undefined)
    .sort((a, b) => a.cardOrder! - b.cardOrder!)
    .flatMap((p) => {
      const v = readProperty(o, p, fns, ctx);
      // Only what this object actually has: a missing reading is left out, not shown as a dash.
      if (v === undefined || v === null) return [];
      let bar: number | undefined;
      if (p.bar && typeof v === 'number') {
        const max = typeof p.bar.max === 'number' ? p.bar.max : Number(read(p.bar.max));
        if (max > 0) bar = Math.max(0, Math.min(1, v / max));
      }
      return [{ id: p.id, label: p.label, value: formatValue(p, v), unit: p.unit, bar, level: levelOf(o, p, v, fns, ctx) }];
    });
  const lat = o.props.lat;
  const lon = o.props.lon;
  return {
    // A person may give the object another id to show; sources and links keep the key.
    id: typeof o.props.displayId === 'string' && o.props.displayId ? o.props.displayId : o.id,
    type: t.id,
    typeLabel: t.label,
    title: fill(t.titleTemplate, o),
    kind: String(read(t.kindProperty) ?? t.label),
    zone: String(read(t.zoneProperty) ?? ''),
    health: Number(read(t.healthProperty) ?? 100),
    hasHealth: !!t.healthProperty,
    status: statusProp ? formatValue(statusProp, statusRaw) : '',
    statusLevel: statusProp ? levelOf(o, statusProp, statusRaw, fns, ctx) : undefined,
    metrics,
    latLon: typeof lat === 'number' && typeof lon === 'number' ? { lat, lon } : undefined,
  };
}
