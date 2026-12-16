import type { PackageDef } from '@platform/contracts';

/**
 * The objects a version of the definitions names: a lookup in a pipeline's
 * id field (a tracker's IMEI → truck), "always this object", or a source
 * made for one device. The Studio lists them before their data arrives;
 * the runtime drops an object when a new version stops naming it.
 */

export interface NamedObject {
  type: string;
  id: string;
  kind: 'lookup' | 'fixed' | 'subject' | 'register';
  mapping: string;
  source: string;
  /** For a lookup: the field and value that name it (ident = 3520…). */
  field?: string;
  value?: string;
}

const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
const unq = (s: string) => JSON.parse(`"${s}"`) as string;

/**
 * `ident == "A" ? "DT-21" : ident == "B" ? "DT-22" : ""` → [{id: "DT-21", field: 'ident', value: "A"}, …].
 * Also plain string results of a choice: `x > 1 ? "A" : "B"`.
 */
export function lookupIds(expr: string): { id: string; field?: string; value?: string }[] {
  const out: { id: string; field?: string; value?: string }[] = [];
  const re = new RegExp(String.raw`(?:([A-Za-z_][\w.]*)\s*==\s*${STR}\s*)?\?\s*${STR}`, 'g');
  for (const m of expr.matchAll(re)) {
    const id = unq(m[3]);
    if (id) out.push({ id, field: m[1], value: m[2] !== undefined ? unq(m[2]) : undefined });
  }
  return out;
}

/** Take `field == "value" ? "id" :` out of a lookup. Returns the new expression and the values it took out. */
export function dropFromLookup(expr: string, id: string): { expr: string; values: string[] } {
  const values: string[] = [];
  const re = new RegExp(String.raw`[A-Za-z_][\w.]*\s*==\s*${STR}\s*\?\s*${STR}\s*:\s*`, 'g');
  const next = expr.replace(re, (all, v: string, i: string) => {
    if (unq(i) !== id) return all;
    values.push(unq(v));
    return '';
  });
  return { expr: next, values };
}

export function namedObjects(def: PackageDef): NamedObject[] {
  const out: NamedObject[] = [];
  for (const o of def.objects ?? []) out.push({ type: o.type, id: o.id, kind: 'register', mapping: '', source: '' });
  for (const m of def.mappings) {
    const src = def.sources.find((s) => s.id === m.source);
    const base = { type: m.objectType, mapping: m.id, source: m.source };
    if (m.key.from === 'fixed' && m.key.id) out.push({ ...base, id: m.key.id, kind: 'fixed' });
    else if (m.key.from === 'subject' && typeof src?.settings.subject === 'string' && src.settings.subject) out.push({ ...base, id: src.settings.subject, kind: 'subject' });
    else if (m.key.from === 'field') {
      const path = m.key.path;
      const c = m.computed?.find((x) => x.path === path);
      if (c) for (const l of lookupIds(c.expr)) out.push({ ...base, id: l.id, kind: 'lookup', field: l.field, value: l.value });
    }
  }
  return out;
}
