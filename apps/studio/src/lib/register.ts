import type { KitDef, ObjectLink, ObjectTypeDef, PackageDef, RegisteredObject, RelationKind } from '@platform/contracts';
import { expandKit, readiness, Relations, type WatchedObject } from '@platform/runtime';

/**
 * The object register in the Studio: kits that fit a type, the parts tree
 * of a host, registering (alone or with a kit) and taking objects out.
 */

/** Relation kinds in words, from the object's side and from the other side. */
export const RELATION: Record<RelationKind, { out: string; in: string; about: string }> = {
  'installed-in': { out: 'Installed in', in: 'Has part', about: 'A part fitted on a machine, pole or building.' },
  'depends-on': { out: 'Needs', in: 'Needed by', about: 'Needs the other to work, by data (wifi, cellular) or power (DC, AC).' },
  'runs-on': { out: 'Runs on', in: 'Runs', about: 'Software on a device.' },
  'operated-by': { out: 'Operated by', in: 'Operates', about: 'The person in charge of it.' },
  'assigned-to': { out: 'Assigned to', in: 'Has assigned', about: 'Work it is doing.' },
  'in-place': { out: 'In', in: 'Holds', about: 'The area or place it is in.' },
  about: { out: 'About', in: 'Subject of', about: 'A record about the other object.' },
};
export const RELATION_KINDS = Object.keys(RELATION) as RelationKind[];

export const FAMILY_LABEL: Record<NonNullable<ObjectTypeDef['family']>, string> = {
  asset: 'Asset',
  device: 'Device',
  software: 'Software',
  person: 'Person',
  place: 'Place',
  work: 'Work',
};

/** Kits that apply to a type (by its id or one of its interfaces). */
export function kitsFor(def: PackageDef, typeId: string): KitDef[] {
  const t = def.objectTypes.find((x) => x.id === typeId);
  return (def.kits ?? []).filter((k) => k.appliesTo.some((a) => a === typeId || t?.interfaces?.includes(a)));
}

export const registered = (def: PackageDef, id: string) => (def.objects ?? []).find((o) => o.id === id);

export interface PartNode {
  id: string;
  type: string;
  /** How it hangs under its parent: installed in it, or runs on it. */
  how: 'installed-in' | 'runs-on';
  children: PartNode[];
}

/** The parts of a host as a tree: installed parts, and software on them. */
export function partTree(rel: Relations, host: string, seen = new Set<string>([host])): PartNode[] {
  const out: PartNode[] = [];
  for (const how of ['installed-in', 'runs-on'] as const)
    for (const e of rel.linksTo(host, how)) {
      if (seen.has(e.from)) continue;
      seen.add(e.from);
      out.push({ id: e.from, type: rel.objects.get(e.from)?.type ?? '', how, children: partTree(rel, e.from, seen) });
    }
  return out;
}

export const flatParts = (nodes: PartNode[]): PartNode[] => nodes.flatMap((n) => [n, ...flatParts(n.children)]);

/** A part id from the host's and the slot's: HT-01 + router → HT-01-ROUTER. */
export const suggestId = (host: string, slot: string) => `${host}-${slot.toUpperCase()}`;

/** Ids already taken in the register or by a type's running objects. */
export function idTaken(def: PackageDef, id: string, known: string[] = []) {
  const k = id.trim().toLowerCase();
  return (def.objects ?? []).some((o) => o.id.toLowerCase() === k) || known.some((x) => x.toLowerCase() === k);
}

/** Add or update an object in the register (keeps its links and kit). */
export function putObject(d: PackageDef, o: RegisteredObject) {
  const list = (d.objects ??= []);
  const i = list.findIndex((x) => x.id === o.id);
  if (i < 0) list.push(o);
  else list[i] = { ...list[i], ...o, links: [...(list[i].links ?? []), ...(o.links ?? []).filter((l) => !(list[i].links ?? []).some((x) => x.kind === l.kind && x.to === l.to))] };
}

/** Register a host with a kit: the host (added, or kept), its parts and their relations. */
export function registerWithKit(d: PackageDef, kit: KitDef, host: { id: string; type: string; name?: string; attributes?: Record<string, unknown> }, ids: Record<string, { id: string; name?: string; attributes?: Record<string, unknown> }>) {
  // A full time, not a date: a UTC date can still be in the future here.
  const since = new Date().toISOString();
  const { objects } = expandKit(kit, host, ids, since);
  const [h, ...parts] = objects;
  const have = registered(d, h.id);
  putObject(d, { ...h, name: h.name || have?.name, attributes: { ...(have?.attributes ?? {}), ...(h.attributes ?? {}) } });
  for (const p of parts) putObject(d, p);
}

/** Take an object out of the register. Its parts stay registered, no longer installed in it; links to it end. */
export function unregister(d: PackageDef, id: string) {
  d.objects = (d.objects ?? []).filter((o) => o.id !== id).map((o) => (o.links?.some((l) => l.to === id) ? { ...o, links: o.links.filter((l) => l.to !== id) } : o));
}

/** In words: "Needs RT-07 (data, wifi)". */
export function linkText(l: ObjectLink) {
  const how = [l.medium, l.via].filter(Boolean).join(', ');
  return how ? `${how}` : '';
}

/** "17 Dec 2026" in local time. */
export const sinceText = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** The values to show: register attributes (the draft) over what the running twin holds. */
export function objectValues(def: PackageDef, id: string, w?: WatchedObject) {
  const reg = registered(def, id);
  const values: Record<string, unknown> = { ...(w?.props ?? {}), ...(reg?.attributes ?? {}) };
  if (reg?.name) values.name = reg.name;
  return values;
}

export interface Ready {
  text: string;
  tone: 'ok' | 'warn' | 'alarm' | 'off';
  parts?: { text: string; tone: 'ok' | 'warn' | 'alarm' | 'off' };
}

/** "Attributes 4/5 · Telemetry 3/4 live · Calculated 1/1" and, for a host, "Parts 5/6 up · camera down, caused by battery". */
export function readyLine(def: PackageDef, t: ObjectTypeDef, id: string, objects: Record<string, WatchedObject> | undefined, rel: Relations, live: boolean, now: number): Ready {
  const w = objects?.[id];
  const r = readiness(def, t, objectValues(def, id, w), w?.propsAt ?? {}, w?.calc ?? {}, now);
  const bits = [`Attributes ${r.attributes.set}/${r.attributes.of}`];
  if (r.telemetry.of) bits.push(live && w ? `Telemetry ${r.telemetry.live}/${r.telemetry.of} live` : `Telemetry ${r.telemetry.of} (open Vision to see them live)`);
  if (r.calculated.of) bits.push(live && w ? `Calculated ${r.calculated.ok}/${r.calculated.of}` : `Calculated ${r.calculated.of}`);
  const attrsOk = r.attributes.set === r.attributes.of;
  const out: Ready = { text: bits.join(' · '), tone: !attrsOk ? 'warn' : live && w ? (r.ready ? 'ok' : 'warn') : 'off' };
  const parts = flatParts(partTree(rel, id));
  if (parts.length) {
    if (!live) out.parts = { text: `Parts ${parts.length} · open Vision to see whether they are up`, tone: 'off' };
    else {
      const h = (x: string) => objects?.[x]?.health ?? 'unknown';
      const up = parts.filter((p) => h(p.id) === 'up').length;
      const down = parts.filter((p) => h(p.id) === 'down');
      const name = (x: string) => rel.objects.get(x)?.name ?? x;
      const why = down.slice(0, 2).map((p) => {
        const cause = objects?.[p.id]?.cause?.[0];
        return `${name(p.id)} down${cause ? `, caused by ${name(cause)}` : ''}`;
      });
      const none = parts.length - up - down.length;
      out.parts = { text: [`Parts ${up}/${parts.length} up`, ...why, ...(none ? [`${none} with no data yet`] : [])].join(' · '), tone: down.length ? 'alarm' : up === parts.length ? 'ok' : 'warn' };
    }
  }
  return out;
}

