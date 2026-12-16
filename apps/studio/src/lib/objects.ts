import type { MappingDef, PackageDef } from '@platform/contracts';

/**
 * Every object the twin knows about, one row each: the ones the definitions
 * name (a tracker's truck, "always one object", one source per device, a
 * placed pin) and the ones the running twin holds. Objects are not stored
 * in the definitions as such: this pulls them together so people can find
 * a truck they just added before its first message arrives.
 */

export type ObjectState = 'live' | 'quiet' | 'waiting' | 'draft' | 'unknown';

/** How the definitions name an object. */
export interface Origin {
  kind: 'lookup' | 'fixed' | 'subject' | 'pin';
  /** In words: "Tracker 352094081234567 (ident)", "Always this object", "Its own source", "Placed on the site". */
  text: string;
  mapping?: string;
  source?: string;
}

export interface ObjectRow {
  id: string;
  type: string;
  state: ObjectState;
  origins: Origin[];
  /** Running twin: last change (ms). */
  seen?: number;
  /** The running twin holds it. */
  live: boolean;
  /** Named in the published version (false: only in the draft). */
  published: boolean;
}

/** Last change older than this: quiet, not live. */
export const QUIET_MS = 120_000;

export const STATE_LABEL: Record<ObjectState, string> = {
  live: 'Live',
  quiet: 'No data lately',
  waiting: 'Waiting for data',
  draft: 'In the draft',
  unknown: 'Published · Vision not open',
};

export const STATE_ABOUT: Record<ObjectState, string> = {
  live: 'Vision holds it and its data changed in the last 2 minutes.',
  quiet: 'Vision holds it, but nothing changed for 2 minutes or more.',
  waiting: 'Published, but no data has arrived for it yet: it shows in Vision with its first record.',
  draft: 'Only in the draft: publish to make it live.',
  unknown: 'Published. Open Vision to see whether its data arrives.',
};

/**
 * `ident == "A" ? "DT-21" : ident == "B" ? "DT-22" : ""` → [["DT-21", 'ident', "A"], …].
 * Also plain string results of a choice: `x > 1 ? "A" : "B"`.
 */
export function lookupIds(expr: string): { id: string; field?: string; value?: string }[] {
  const out: { id: string; field?: string; value?: string }[] = [];
  const str = String.raw`"((?:[^"\\]|\\.)*)"`;
  const re = new RegExp(String.raw`(?:([A-Za-z_][\w.]*)\s*==\s*${str}\s*)?\?\s*${str}`, 'g');
  for (const m of expr.matchAll(re)) {
    const id = JSON.parse(`"${m[3]}"`) as string;
    if (id) out.push({ id, field: m[1], value: m[2] !== undefined ? (JSON.parse(`"${m[2]}"`) as string) : undefined });
  }
  return out;
}

/** The objects a version of the definitions names, by type. */
export function definedObjects(def: PackageDef): Map<string, { id: string; type: string; origins: Origin[] }> {
  const out = new Map<string, { id: string; type: string; origins: Origin[] }>();
  const add = (type: string, id: string, o: Origin) => {
    const k = `${type}\u0000${id}`;
    const row = out.get(k) ?? { id, type, origins: [] };
    if (!row.origins.some((x) => x.kind === o.kind && x.mapping === o.mapping)) row.origins.push(o);
    out.set(k, row);
  };
  for (const m of def.mappings) {
    const src = def.sources.find((s) => s.id === m.source);
    const srcLabel = src?.label ?? m.source;
    if (m.key.from === 'fixed' && m.key.id) add(m.objectType, m.key.id, { kind: 'fixed', text: `Always this object · ${srcLabel}`, mapping: m.id, source: m.source });
    if (m.key.from === 'subject' && typeof src?.settings.subject === 'string' && src.settings.subject) add(m.objectType, src.settings.subject, { kind: 'subject', text: `Its own source: ${srcLabel}`, mapping: m.id, source: m.source });
    if (m.key.from === 'field') for (const l of keyLookups(m)) add(m.objectType, l.id, { kind: 'lookup', text: l.field && l.value ? `Records with ${l.field} = ${l.value} · ${srcLabel}` : `Named in ${m.label ?? m.id} · ${srcLabel}`, mapping: m.id, source: m.source });
  }
  for (const p of def.site?.pins ?? []) if (p.type) add(p.type, p.objectId, { kind: 'pin', text: 'Placed on the site' });
  return out;
}

function keyLookups(m: MappingDef) {
  if (m.key.from !== 'field') return [];
  const path = m.key.path;
  const c = m.computed?.find((x) => x.path === path);
  return c ? lookupIds(c.expr) : [];
}

export interface ReportLike {
  at: number;
  ids?: Record<string, string[]>;
  seen?: Record<string, Record<string, number>>;
}

/**
 * All objects: named in the working definitions or the published ones, or
 * held by the running twin (when `live` says the report is current).
 */
export function listObjects(working: PackageDef, published: PackageDef, report: ReportLike | null, live: boolean, now = Date.now()): ObjectRow[] {
  const work = definedObjects(working);
  const pub = definedObjects(published);
  const rows = new Map<string, ObjectRow>();
  const typeOk = new Set(working.objectTypes.map((t) => t.id));
  for (const [k, d] of work) rows.set(k, { id: d.id, type: d.type, origins: d.origins, live: false, published: pub.has(k), state: 'draft' });
  if (live && report?.ids)
    for (const [type, ids] of Object.entries(report.ids)) {
      if (!typeOk.has(type)) continue;
      for (const id of ids) {
        const k = `${type}\u0000${id}`;
        const row = rows.get(k) ?? { id, type, origins: [], live: false, published: true, state: 'live' as ObjectState };
        row.live = true;
        row.published = true;
        row.seen = report.seen?.[type]?.[id];
        rows.set(k, row);
      }
    }
  for (const r of rows.values()) {
    r.state = r.live ? (r.seen !== undefined && now - r.seen > QUIET_MS ? 'quiet' : 'live') : !r.published ? 'draft' : live ? 'waiting' : 'unknown';
  }
  const order: Record<ObjectState, number> = { draft: 0, waiting: 1, unknown: 2, quiet: 3, live: 4 };
  return [...rows.values()].sort((a, b) => a.type.localeCompare(b.type) || order[a.state] - order[b.state] || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** "12 s ago", "4 min ago", "2 h ago". */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
