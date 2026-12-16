import type { KitDef, ObjectLink, PackageDef, PinDef, RegisteredObject, RelationKind } from '@platform/contracts';

/**
 * How registered objects relate: parts installed in hosts, what depends on
 * what (by data or power), software on devices, people and work. Answers
 * where a part is (its host's place plus its mount), which object owns an
 * identifier a feed sends, why something is down (root cause) and what goes
 * down with it (impact). Built from the register of one definition version.
 */

export type Health = 'up' | 'down' | 'unknown';

export interface Place {
  x: number;
  y: number;
  z: number;
  heading?: number;
  /** The object whose pin it comes from (itself or a host). */
  from: string;
}

export interface Edge extends ObjectLink {
  from: string;
}

/** Relations that make one object need another to work. */
const NEEDS: RelationKind[] = ['depends-on', 'runs-on'];

const holds = (l: ObjectLink, now: number) => (!l.since || Date.parse(l.since) <= now) && (!l.until || Date.parse(l.until) > now);

/** Identifiers compare without case or surrounding spaces (MAC addresses, serials). */
export const idKey = (v: unknown) => String(v).trim().toLowerCase();

export class Relations {
  private out = new Map<string, Edge[]>();
  private into = new Map<string, Edge[]>();
  private ids = new Map<string, string>();
  /** Identifier values held by more than one object (a feed naming them cannot be placed). */
  readonly identityConflicts: [string, string[]][] = [];
  readonly objects: Map<string, RegisteredObject>;

  constructor(
    def: Pick<PackageDef, 'objects' | 'objectTypes'>,
    private now = () => Date.now(),
  ) {
    this.objects = new Map((def.objects ?? []).map((o) => [o.id, o]));
    const clash = new Map<string, Set<string>>();
    const claim = (v: unknown, id: string) => {
      if (v === undefined || v === null || v === '') return;
      const k = idKey(v);
      const cur = this.ids.get(k);
      if (cur && cur !== id) clash.set(k, (clash.get(k) ?? new Set([cur])).add(id));
      else this.ids.set(k, id);
    };
    for (const o of def.objects ?? []) {
      claim(o.id, o.id);
      const t = def.objectTypes.find((x) => x.id === o.type);
      for (const p of t?.properties ?? []) if (p.identifier) claim(o.attributes?.[p.id], o.id);
      for (const l of o.links ?? []) {
        const e: Edge = { ...l, from: o.id };
        (this.out.get(o.id) ?? this.out.set(o.id, []).get(o.id)!).push(e);
        (this.into.get(l.to) ?? this.into.set(l.to, []).get(l.to)!).push(e);
      }
    }
    for (const [k, set] of clash) {
      this.ids.delete(k);
      this.identityConflicts.push([k, [...set]]);
    }
  }

  /** The object a feed's identifier belongs to (its id, IMEI, serial…). */
  identity(value: unknown): string | undefined {
    return value === undefined || value === null || value === '' ? undefined : this.ids.get(idKey(value));
  }

  /** Current relations from an object (optionally of one kind). */
  links(id: string, kind?: RelationKind): Edge[] {
    const t = this.now();
    return (this.out.get(id) ?? []).filter((l) => holds(l, t) && (!kind || l.kind === kind));
  }

  /** Current relations to an object (optionally of one kind). */
  linksTo(id: string, kind?: RelationKind): Edge[] {
    const t = this.now();
    return (this.into.get(id) ?? []).filter((l) => holds(l, t) && (!kind || l.kind === kind));
  }

  /** Every relation of an object, current and past (its history). */
  history(id: string): Edge[] {
    return [...(this.out.get(id) ?? []), ...(this.into.get(id) ?? [])];
  }

  /** What it is installed in now. */
  hostOf(id: string): string | undefined {
    return this.links(id, 'installed-in')[0]?.to;
  }

  /** The outermost host (a camera on a pole on a trailer → the trailer). */
  topHost(id: string): string {
    const seen = new Set([id]);
    let cur = id;
    for (let h = this.hostOf(cur); h && !seen.has(h); h = this.hostOf(cur)) seen.add((cur = h));
    return cur;
  }

  /** Parts installed in a host, their parts (deep), and software running on them. */
  parts(host: string, deep = true): string[] {
    const out: string[] = [];
    const walk = (h: string) => {
      for (const e of [...this.linksTo(h, 'installed-in'), ...(h === host ? [] : this.linksTo(h, 'runs-on'))])
        if (e.from !== host && !out.includes(e.from)) {
          out.push(e.from);
          if (deep) walk(e.from);
        }
    };
    walk(host);
    return out;
  }

  /** What it needs to work now (depends on, runs on), optionally by one medium. */
  needs(id: string, medium?: 'data' | 'power'): Edge[] {
    return this.links(id).filter((l) => NEEDS.includes(l.kind) && (!medium || (l.medium ?? (l.kind === 'runs-on' ? 'data' : undefined)) === medium));
  }

  /** What needs it to work now. */
  neededBy(id: string): Edge[] {
    return this.linksTo(id).filter((l) => NEEDS.includes(l.kind));
  }

  /**
   * Why an object is down: the furthest-up objects on its data and power
   * paths that are down themselves. Empty when it is not down; itself when
   * nothing it needs is down.
   */
  rootCause(id: string, health: (id: string) => Health): string[] {
    if (health(id) !== 'down') return [];
    const causes = new Set<string>();
    const seen = new Set<string>();
    const walk = (cur: string) => {
      if (seen.has(cur)) return;
      seen.add(cur);
      const down = this.needs(cur).map((e) => e.to).filter((x) => health(x) === 'down');
      if (!down.length) causes.add(cur);
      else for (const d of down) walk(d);
    };
    walk(id);
    return [...causes];
  }

  /** Everything that stops working when this object does (transitively, by data or power). */
  impact(id: string): string[] {
    const out: string[] = [];
    const walk = (cur: string) => {
      for (const e of this.neededBy(cur))
        if (e.from !== id && !out.includes(e.from)) {
          out.push(e.from);
          walk(e.from);
        }
    };
    walk(id);
    return out;
  }

  /** Where it stands: its own pin, else its host's place plus its mount. */
  placeOf(id: string, pins: PinDef[] = []): Place | undefined {
    const seen = new Set<string>();
    let cur = id;
    const off = { x: 0, y: 0, z: 0 };
    for (;;) {
      if (seen.has(cur)) return undefined;
      seen.add(cur);
      const pin = pins.find((p) => p.objectId === cur);
      if (pin) {
        // A mount is in the host model's own axes (x forward), turned as Vision turns the model: by 90° − heading.
        const h = pin.heading === undefined ? 0 : ((90 - pin.heading) * Math.PI) / 180;
        const dx = off.x * Math.cos(h) + off.z * Math.sin(h);
        const dz = -off.x * Math.sin(h) + off.z * Math.cos(h);
        return { x: pin.x + dx, y: off.y, z: pin.z + dz, heading: pin.heading, from: cur };
      }
      const link = this.links(cur, 'installed-in')[0];
      if (!link) return undefined;
      off.x += link.mount?.x ?? 0;
      off.y += link.mount?.y ?? 0;
      off.z += link.mount?.z ?? 0;
      cur = link.to;
    }
  }

  /** How a host's parts are doing. */
  rollup(host: string, health: (id: string) => Health): { parts: number; up: number; down: number; unknown: number; worst: Health; downParts: string[] } {
    const ps = this.parts(host);
    const r = { parts: ps.length, up: 0, down: 0, unknown: 0, worst: 'up' as Health, downParts: [] as string[] };
    for (const p of ps) {
      const h = health(p);
      r[h]++;
      if (h === 'down') r.downParts.push(p);
    }
    r.worst = r.down ? 'down' : r.unknown ? 'unknown' : 'up';
    return r;
  }
}

/**
 * Register a host with a kit: its parts as objects, each installed in the
 * host (at its mount) and with the kit's relations between them. `ids`
 * gives each slot's object id (and, optionally, its name and attributes);
 * slots without one are left out unless required.
 */
export function expandKit(kit: KitDef, host: { id: string; type: string; name?: string; attributes?: Record<string, unknown> }, ids: Record<string, { id: string; name?: string; attributes?: Record<string, unknown> }>, since?: string): { objects: RegisteredObject[]; missing: string[] } {
  const missing = kit.parts.filter((p) => p.required && !ids[p.slot]?.id).map((p) => p.slot);
  const idOf = (slot: string) => (slot === 'host' ? host.id : ids[slot]?.id);
  const objects: RegisteredObject[] = [{ id: host.id, type: host.type, name: host.name, attributes: host.attributes }];
  for (const p of kit.parts) {
    const me = ids[p.slot];
    if (!me?.id) continue;
    const links: ObjectLink[] = [];
    const own = p.links ?? [];
    // Every part is installed in the host, except software, which runs on another part.
    if (!own.some((l) => l.kind === 'installed-in' || l.kind === 'runs-on')) links.push({ kind: 'installed-in', to: host.id, ...(p.mount ? { mount: p.mount } : {}), ...(since ? { since } : {}) });
    for (const l of own) {
      const to = idOf(l.to);
      if (!to) continue;
      links.push({ kind: l.kind, to, ...(l.medium ? { medium: l.medium } : {}), ...(l.via ? { via: l.via } : {}), ...(l.kind === 'installed-in' && p.mount ? { mount: p.mount } : {}), ...(since ? { since } : {}) });
    }
    objects.push({ id: me.id, type: p.type, name: me.name ?? `${host.name ?? host.id} ${p.label.toLowerCase()}`, attributes: me.attributes, links, kit: { id: kit.id, slot: p.slot, host: host.id } });
  }
  objects[0].kit = { id: kit.id };
  return { objects, missing };
}
