import type { PackageDef } from '@platform/contracts';
import { dropFromLookup, lookupIds, namedObjects } from '@platform/runtime';
import { unregister } from './register';

export { lookupIds };

/**
 * Every object the twin knows about, one row each: the ones the definitions
 * name (a tracker's vehicle, "always one object", one source per device, a
 * placed pin) and the ones the running twin holds. Objects are not stored
 * in the definitions as such: this pulls them together so people can find
 * a vehicle they just added before its first message arrives.
 */

export type ObjectState = 'live' | 'quiet' | 'waiting' | 'draft' | 'unknown' | 'removed';

/** How the definitions name an object. */
export interface Origin {
  kind: 'lookup' | 'fixed' | 'subject' | 'pin' | 'register';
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
  removed: 'Removed in the draft',
};

export const STATE_ABOUT: Record<ObjectState, string> = {
  live: 'Vision holds it and its data changed in the last 2 minutes.',
  quiet: 'Vision holds it, but nothing changed for 2 minutes or more.',
  waiting: 'Published, but no data has arrived for it yet: it shows in Vision with its first record.',
  draft: 'Only in the draft: publish to make it live.',
  unknown: 'Published. Open Vision to see whether its data arrives.',
  removed: 'Removed in the draft: publish and Vision drops it. Discard or undo to keep it.',
};

/** The objects a version of the definitions names, by type. */
export function definedObjects(def: PackageDef): Map<string, { id: string; type: string; origins: Origin[] }> {
  const out = new Map<string, { id: string; type: string; origins: Origin[] }>();
  const add = (type: string, id: string, o: Origin) => {
    const k = `${type}\u0000${id}`;
    const row = out.get(k) ?? { id, type, origins: [] };
    if (!row.origins.some((x) => x.kind === o.kind && x.mapping === o.mapping)) row.origins.push(o);
    out.set(k, row);
  };
  for (const n of namedObjects(def)) {
    const srcLabel = def.sources.find((s) => s.id === n.source)?.label ?? n.source;
    const m = def.mappings.find((x) => x.id === n.mapping);
    const text =
      n.kind === 'register' ? 'In the register' : n.kind === 'fixed' ? `Always this object · ${srcLabel}` : n.kind === 'subject' ? `Its own source: ${srcLabel}` : n.field && n.value ? `Records with ${n.field} = ${n.value} · ${srcLabel}` : `Named in ${m?.label ?? n.mapping} · ${srcLabel}`;
    add(n.type, n.id, { kind: n.kind, text, mapping: n.mapping, source: n.source });
  }
  for (const p of def.site?.pins ?? []) if (p.type) add(p.type, p.objectId, { kind: 'pin', text: 'Placed on the site' });
  return out;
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
  // Named in the published version but not in the draft: being removed.
  const removed = new Set<string>();
  for (const [k, d] of pub) if (!work.has(k) && typeOk.has(d.type)) (removed.add(k), rows.set(k, { id: d.id, type: d.type, origins: d.origins, live: false, published: true, state: 'removed' }));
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
    r.state = removed.has(`${r.type}\u0000${r.id}`) ? 'removed' : r.live ? (r.seen === 0 ? 'waiting' : r.seen !== undefined && now - r.seen > QUIET_MS ? 'quiet' : 'live') : !r.published ? 'draft' : live ? 'waiting' : 'unknown';
  }
  const order: Record<ObjectState, number> = { removed: 0, draft: 1, waiting: 2, unknown: 3, quiet: 4, live: 5 };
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

// ───────────────────────── removing an object ─────────────────────────

export interface Removal {
  /** Why it cannot be removed here, if it cannot. */
  blocked?: string;
  /** What will change, in words. */
  changes: string[];
  apply: (d: PackageDef) => void;
}

/**
 * Take an object out of the definitions: its IMEI out of the tracker
 * lookups (and the demo tracker's list), its "always this object" pipeline,
 * its own source, its pin. A tracker source left with no vehicle goes too.
 */
export function removalPlan(def: PackageDef, type: string, id: string): Removal {
  const named = namedObjects(def).filter((n) => n.type === type && n.id === id);
  const pins = (def.site?.pins ?? []).filter((p) => p.objectId === id && (!p.type || p.type === type));
  const changes: string[] = [];
  if (!named.length && !pins.length) {
    return {
      blocked: `${id} is not named in the definitions: a source sends it under its own id${def.mappings.some((m) => m.objectType === type) ? ` (${[...new Set(def.mappings.filter((m) => m.objectType === type).map((m) => def.sources.find((s) => s.id === m.source)?.label ?? m.source))].join(', ')})` : ''}, so it comes back with its next record. Stop that system sending it, or remove the whole source on the Sources page.`,
      changes: [],
      apply: () => {},
    };
  }
  const label = (sid: string) => def.sources.find((s) => s.id === sid)?.label ?? sid;
  const lookups = named.filter((n) => n.kind === 'lookup');
  const sourcesOfLookups = [...new Set(lookups.map((n) => n.source))];
  // Sources whose every named object would be gone: they go with their pipelines.
  const after = namedObjects(def).filter((n) => !(n.type === type && n.id === id));
  const emptied = sourcesOfLookups.filter((sid) => !after.some((n) => n.source === sid));
  for (const n of lookups) if (!emptied.includes(n.source)) changes.push(`Pipeline “${def.mappings.find((m) => m.id === n.mapping)?.label ?? n.mapping}”: stop naming ${id}${n.value ? ` (${n.field} = ${n.value}): its records are dropped` : ''}.`);
  for (const sid of sourcesOfLookups) {
    const s = def.sources.find((x) => x.id === sid);
    if (!emptied.includes(sid) && typeof s?.settings.devices === 'string' && lookups.some((n) => n.value && String(s.settings.devices).split(',').map((x) => x.trim()).includes(n.value))) changes.push(`${label(sid)}: stop simulating its tracker.`);
  }
  for (const sid of emptied) changes.push(`${label(sid)}: it names no other object, so the source goes with its ${def.mappings.filter((m) => m.source === sid).length} pipeline(s).`);
  const own = named.filter((n) => n.kind === 'subject' || n.kind === 'fixed');
  const ownSources = [...new Set(own.map((n) => n.source))].filter((sid) => !emptied.includes(sid) && def.mappings.filter((m) => m.source === sid).every((m) => own.some((n) => n.mapping === m.id) || m.key.from === 'subject'));
  for (const n of own) if (!ownSources.includes(n.source)) changes.push(`Pipeline “${def.mappings.find((m) => m.id === n.mapping)?.label ?? n.mapping}”: removed (it only fed ${id}).`);
  for (const sid of ownSources) changes.push(`${label(sid)}: removed with its pipelines (it only fed ${id}).`);
  if (pins.length) changes.push(`Its place on the site: removed.`);
  const inRegister = named.some((n) => n.kind === 'register');
  if (inRegister) {
    const parts = (def.objects ?? []).filter((o) => o.links?.some((l) => l.to === id && (l.kind === 'installed-in' || l.kind === 'runs-on')));
    const others = (def.objects ?? []).filter((o) => o.id !== id && o.links?.some((l) => l.to === id)).length;
    changes.push(`Out of the register${parts.length ? `. Its ${parts.length} part(s) stay registered, no longer fitted to it: ${parts.map((o) => o.id).join(', ')}` : ''}${others > parts.length ? `. ${others - parts.length} other relation(s) to it end` : ''}.`);
  }
  changes.push('After publishing, Vision drops it. Until then it all sits in the draft: undo or discard keeps it.');

  return {
    changes,
    apply: (d) => {
      const imeis = new Map<string, string[]>();
      for (const m of d.mappings)
        for (const c of m.computed ?? []) {
          const r = dropFromLookup(c.expr, id);
          if (r.values.length) {
            c.expr = r.expr;
            imeis.set(m.source, [...new Set([...(imeis.get(m.source) ?? []), ...r.values])]);
          }
        }
      // The demo tracker: its devices and the vehicles they follow are lists in the same order.
      for (const [sid, vals] of imeis) {
        const s = d.sources.find((x) => x.id === sid);
        if (!s || typeof s.settings.devices !== 'string') continue;
        const dev = s.settings.devices.split(',').map((x) => x.trim());
        const fol = typeof s.settings.follow === 'string' ? s.settings.follow.split(',').map((x) => x.trim()) : null;
        const keep = dev.map((x, i) => (vals.includes(x) ? -1 : i)).filter((i) => i >= 0);
        s.settings = { ...s.settings, devices: keep.map((i) => dev[i]).join(', '), ...(fol ? { follow: keep.map((i) => fol[i] ?? fol[0]).join(', ') } : {}) };
      }
      const gone = new Set([...emptied, ...ownSources]);
      const ownMappings = new Set(own.filter((n) => !gone.has(n.source)).map((n) => n.mapping));
      d.mappings = d.mappings.filter((m) => !gone.has(m.source) && !ownMappings.has(m.id));
      d.sources = d.sources.filter((s) => !gone.has(s.id));
      if (d.site?.pins) d.site.pins = d.site.pins.filter((p) => !(p.objectId === id && (!p.type || p.type === type)));
      if (inRegister) unregister(d, id);
    },
  };
}
