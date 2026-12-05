import type { Envelope, FieldMapping, MappingDef, ObjectTypeDef, PropertyType, Transform } from '@platform/contracts';
import type { ObjectStore } from './objectStore';

type Getter = (data: Record<string, unknown>) => unknown;

function getter(path: string): Getter {
  const parts = path.split('.');
  if (parts.length === 1) return (d) => d[path];
  return (d) => {
    let v: unknown = d;
    for (const p of parts) {
      if (v == null || typeof v !== 'object') return undefined;
      v = (v as Record<string, unknown>)[p];
    }
    return v;
  };
}

export function applyTransforms(v: unknown, ts: Transform[] | undefined): unknown {
  if (!ts || v === undefined) return v;
  for (const t of ts) {
    if (t.kind === 'scale' && typeof v === 'number') v = v * t.factor + (t.offset ?? 0);
    else if (t.kind === 'round' && typeof v === 'number') {
      const k = 10 ** t.decimals;
      v = Math.round(v * k) / k;
    } else if (t.kind === 'lookup') v = String(v) in t.table ? t.table[String(v)] : (t.fallback ?? v);
  }
  return v;
}

/** Bring a value to the property's type: "42.5" → 42.5, "true" → true, 17 → "17". */
export function coerce(v: unknown, t: PropertyType | undefined): unknown {
  if (v === undefined || v === null || !t) return v;
  if ((t === 'number' || t === 'integer') && typeof v === 'string') {
    const n = Number(v.trim());
    return v.trim() === '' || !Number.isFinite(n) ? undefined : t === 'integer' ? Math.round(n) : n;
  }
  if (t === 'boolean' && typeof v !== 'boolean') {
    const s = String(v).trim().toLowerCase();
    return ['true', '1', 'yes', 'y', 'on'].includes(s) ? true : ['false', '0', 'no', 'n', 'off', ''].includes(s) ? false : undefined;
  }
  if ((t === 'string' || t === 'enum') && typeof v !== 'string') return typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (t === 'timestamp' && typeof v === 'string') {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : v;
  }
  return v;
}

interface CompiledField {
  property: string;
  type?: PropertyType;
  get: Getter | null;
  constant: unknown;
  transform?: Transform[];
  ifEmpty: boolean;
}

interface Compiled {
  def: MappingDef;
  key: (e: Envelope) => string | undefined;
  fields: CompiledField[];
}

const compileField = (f: FieldMapping, t?: ObjectTypeDef): CompiledField => ({
  property: f.property,
  type: t?.properties.find((p) => p.id === f.property)?.type,
  get: f.path ? getter(f.path) : null,
  constant: f.const,
  transform: f.transform,
  ifEmpty: f.write === 'if-empty',
});

/**
 * Turns source records into object updates, following the published mappings.
 * Mappings are compiled once per definition version; applying one is a few
 * property reads per field.
 */
export class MappingEngine {
  private routes = new Map<string, Compiled[]>();
  /** Records that matched no mapping, per source/stream (shown as "unmapped" in the Studio). */
  unmapped = new Map<string, number>();
  /**
   * Records skipped because their id belongs to an object of another type
   * (e.g. a sensor feed using SUMP-01 while SUMP-01 is the plant's sump).
   * Writing anyway would corrupt that object; the Studio shows these instead.
   */
  conflicts = new Map<string, { count: number; example: string; otherType: string }>();

  constructor(private store: ObjectStore) {}

  load(mappings: MappingDef[], types: ObjectTypeDef[] = []) {
    this.routes.clear();
    this.unmapped.clear();
    this.conflicts.clear();
    for (const m of mappings) {
      const t = types.find((x) => x.id === m.objectType);
      const k = `${m.source}/${m.stream}`;
      const keyGet = m.key.from === 'field' ? getter(m.key.path) : null;
      const c: Compiled = {
        def: m,
        key: keyGet
          ? (e) => {
              const v = keyGet(e.data);
              return v === undefined || v === null || v === '' ? undefined : String(v);
            }
          : (e) => e.subject,
        fields: m.fields.map((f) => compileField(f, t)),
      };
      const list = this.routes.get(k);
      if (list) list.push(c);
      else this.routes.set(k, [c]);
    }
  }

  apply(e: Envelope) {
    const list = this.routes.get(`${e.source}/${e.type}`);
    if (!list) {
      const k = `${e.source}/${e.type}`;
      this.unmapped.set(k, (this.unmapped.get(k) ?? 0) + 1);
      return;
    }
    for (const c of list) {
      const id = c.key(e);
      if (!id) continue;
      const rec = this.store.get(id);
      if (rec && rec.type !== c.def.objectType) {
        const k = this.conflicts.get(c.def.id);
        if (k) k.count++;
        else this.conflicts.set(c.def.id, { count: 1, example: id, otherType: rec.type });
        continue;
      }
      const props: Record<string, unknown> = {};
      const existing = rec?.props;
      for (const f of c.fields) {
        if (f.ifEmpty && existing && existing[f.property] != null) continue;
        const v = applyTransforms(coerce(f.get ? f.get(e.data) : f.constant, f.type === 'string' || f.type === 'enum' ? undefined : f.type), f.transform);
        if (v !== undefined) props[f.property] = v;
      }
      if (c.def.mode === 'patch') this.store.patch(id, props, e.time);
      else this.store.upsert(c.def.objectType, id, props, e.time);
    }
  }
}
