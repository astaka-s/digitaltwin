import type { ObjectTypeDef, PackageDef, PropertyDef, PropertyKind } from '@platform/contracts';

/**
 * Attributes, telemetry and calculated values: what kind each property is,
 * and whether an object has them (attributes set, telemetry live,
 * calculated values computing). Shared by the Studio and the runtime.
 */

export const KIND_LABELS: Record<PropertyKind, string> = { attribute: 'Attributes', telemetry: 'Telemetry', calculated: 'Calculated' };

/** The property's kind; when not given, from how it is filled. */
export function propertyKind(p: PropertyDef): PropertyKind {
  if (p.kind) return p.kind;
  if (p.derive || p.systemOfRecord === 'derived') return 'calculated';
  if (p.systemOfRecord === 'static' || p.systemOfRecord === 'erp' || p.systemOfRecord === 'person') return 'attribute';
  return 'telemetry';
}

/** Default: a reading older than this is stale. */
export const STALE_AFTER_MS = 120_000;

export type AttributeState = 'set' | 'missing' | 'optional';
export type TelemetryState = 'live' | 'stale' | 'never' | 'unbound';
export type CalculatedState = 'ok' | 'waiting' | 'error';

const empty = (v: unknown) => v === undefined || v === null || v === '';

export function attributeState(p: PropertyDef, value: unknown): AttributeState {
  return !empty(value) ? 'set' : p.optional ? 'optional' : 'missing';
}

/** Live within 3× the expected interval (default 2 min). */
export function telemetryState(p: PropertyDef, at: number | undefined, bound: boolean, now = Date.now()): TelemetryState {
  if (!bound) return 'unbound';
  if (!at) return 'never';
  const window = p.expectEverySec ? Math.max(p.expectEverySec * 3000, 10_000) : STALE_AFTER_MS;
  return now - at <= window ? 'live' : 'stale';
}

export function calculatedState(value: unknown, error?: string): CalculatedState {
  return error ? 'error' : empty(value) || (typeof value === 'number' && !Number.isFinite(value)) ? 'waiting' : 'ok';
}

/** Properties a mapping of the definitions writes, for a type (or an interface it has). */
export function boundProperties(def: Pick<PackageDef, 'mappings'>, t: ObjectTypeDef): Set<string> {
  const out = new Set<string>();
  for (const m of def.mappings) {
    if (m.objectType !== t.id && !(t.interfaces ?? []).includes(m.objectType)) continue;
    for (const f of m.fields) out.add(f.property);
    for (const f of m.computed ?? []) out.add(f.path);
  }
  return out;
}

export interface Readiness {
  attributes: { set: number; of: number };
  telemetry: { live: number; of: number };
  calculated: { ok: number; of: number };
  /** Required attributes set, every bound telemetry value live, calculated values computing. */
  ready: boolean;
}

/**
 * How complete and live an object is. `values` and `at` are its current
 * property values and their times; `calc` its calculated values.
 */
export function readiness(def: Pick<PackageDef, 'mappings'>, t: ObjectTypeDef, values: Record<string, unknown>, at: Record<string, number>, calc: Record<string, unknown> = {}, now = Date.now()): Readiness {
  const bound = boundProperties(def, t);
  const r: Readiness = { attributes: { set: 0, of: 0 }, telemetry: { live: 0, of: 0 }, calculated: { ok: 0, of: 0 }, ready: false };
  for (const p of t.properties) {
    const k = propertyKind(p);
    if (k === 'attribute') {
      const s = attributeState(p, values[p.id]);
      if (s === 'optional') continue;
      r.attributes.of++;
      if (s === 'set') r.attributes.set++;
    } else if (k === 'telemetry') {
      if (!bound.has(p.id)) continue;
      r.telemetry.of++;
      if (telemetryState(p, at[p.id], true, now) === 'live') r.telemetry.live++;
    } else {
      r.calculated.of++;
      if (calculatedState(calc[p.id]) === 'ok') r.calculated.ok++;
    }
  }
  r.ready = r.attributes.set === r.attributes.of && r.telemetry.live === r.telemetry.of && r.calculated.ok === r.calculated.of;
  return r;
}
