import type { DataPackageDef, Level, ObjectRecord, ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';
import { formatValue, levelOf } from './describe';
import type { Platform } from './platform';

/**
 * The twin as a file system: every node is an object with properties, and
 * folders hold more nodes.
 *
 *   Vehicles / Haul trucks / HT-15 / GPS Tracker / Location / Position
 *   category   type          asset   device        folder     value
 *
 * Categories and types come from the ontology; assets and devices are objects;
 * folders inside an asset come from its data packages (plain folders, named
 * after the device that measures the values); a value ("point") is one
 * property of the asset, with its own properties (unit, limits, source).
 * Values stay on the asset they describe; the package only says where they
 * are filed. Paths use ids, so renaming a label never breaks a link:
 *   vehicles/haul-truck/HT-15/gps-tracker/location/position
 */

export type TreeKind = 'root' | 'category' | 'type' | 'object' | 'device' | 'package' | 'folder' | 'point';

export interface TreeNode {
  path: string;
  label: string;
  kind: TreeKind;
  /** Second line: model, type, or the value's unit and status. */
  sub?: string;
  icon?: string;
  /** The asset (object, its folders and values) or the device. */
  objectId?: string;
  /** For a value: its property id. */
  property?: string;
  hasChildren: boolean;
  /** Items inside (objects in a type, values in a folder). */
  count?: number;
  /** Worst status inside (folders) or the value's status. */
  level?: Level;
  /** For a value: shown text and unit. */
  value?: string;
  unit?: string;
  /** In search results: the folders it is in, by label (Vehicles › Haul trucks › HT-01 › GPS). */
  trail?: string;
}

export interface NodeInfo {
  node: TreeNode;
  /** The node's own properties, as label → shown value. */
  fields: { label: string; value: string; unit?: string; level?: Level }[];
  description?: string;
  updatedAt?: number;
  openAlerts?: number;
}

const DETAILS = 'details';
const STATUS = 'status';
const READINGS = 'readings';
const ROOT_FOLDERS: Record<string, string> = { [DETAILS]: 'Details', [STATUS]: 'Status', [READINGS]: 'Readings' };
const WORST: Record<Level, number> = { ok: 0, warn: 1, alarm: 2 };
const worst = (a: Level | undefined, b: Level | undefined): Level | undefined => (!a ? b : !b ? a : WORST[b] > WORST[a] ? b : a);
export const slugOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'other';
const empty = (v: unknown) => v === undefined || v === null || v === '';

/** Where each property of one object is filed. */
interface Layout {
  /** Folder id at the object level → its label, device and subfolders (folder slug → label and properties). */
  folders: Map<string, { label: string; kind: 'device' | 'package' | 'folder'; deviceId?: string; pkg?: DataPackageDef; sub: Map<string, { label: string; props: string[] }> }>;
}

export class ObjectTree {
  constructor(private p: Platform) {}

  private get def(): PackageDef {
    return this.p.definition;
  }

  private typeOf(id: string) {
    return this.def.objectTypes.find((t) => t.id === id);
  }

  /** Types shown in the browser (alerts are events, not things). */
  private types() {
    return this.def.objectTypes.filter((t) => t.id !== 'alert');
  }

  private categoryOf(t: ObjectTypeDef) {
    return t.category ?? 'Other';
  }

  private read(o: ObjectRecord, p: PropertyDef) {
    return this.p.read(o.id, p.id);
  }

  private show(p: PropertyDef, v: unknown): string {
    if (empty(v)) return '—';
    if (p.type === 'vec3' && Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? x.toFixed(1) : String(x))).join(', ');
    if (p.type === 'timestamp' && typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toLocaleString();
    if (p.type === 'json') {
      const s = JSON.stringify(v);
      return s.length > 60 ? `${s.slice(0, 57)}…` : s;
    }
    return formatValue(p, v);
  }

  private pointLevel(o: ObjectRecord, p: PropertyDef, v: unknown) {
    return levelOf(o, p, v, this.p.functions, this.p.ctx);
  }

  private applies(pkg: DataPackageDef, t: ObjectTypeDef) {
    return pkg.appliesTo.some((x) => x === t.id || t.interfaces?.includes(x));
  }

  /** The folders of one object: its packages (present ones), then Details, Status and Readings for the rest. */
  layout(o: ObjectRecord): Layout {
    const t = this.typeOf(o.type)!;
    const props = new Map(t.properties.map((p) => [p.id, p]));
    const placed = new Map<string, { pkg: string; folder: string }>();
    const isHere = (pkg: DataPackageDef) => {
      if (!this.applies(pkg, t)) return false;
      const all = pkg.folders.flatMap((f) => f.properties).filter((x) => props.has(x));
      return pkg.presentWhen ? !empty(o.props[pkg.presentWhen]) : all.some((x) => !empty(this.read(o, props.get(x)!)));
    };
    const shown = (this.def.dataPackages ?? []).filter(isHere);
    // A package that shows takes over the built-in ones it replaces: their values move into it.
    const replaced = new Map<string, DataPackageDef>();
    for (const pkg of shown) for (const r of pkg.replaces ?? []) replaced.set(r, pkg);
    const present: DataPackageDef[] = [];
    for (const pkg of shown) {
      const by = replaced.get(pkg.id);
      if (by && by !== pkg) {
        for (const f of pkg.folders) for (const x of f.properties) if (props.has(x) && !placed.has(x)) placed.set(x, { pkg: by.id, folder: '' });
        continue;
      }
      present.push(pkg);
      for (const f of pkg.folders) for (const x of f.properties) if (props.has(x)) placed.set(x, { pkg: pkg.id, folder: f.folder });
    }
    const folders: Layout['folders'] = new Map();
    const devices = new Map<string, string>();
    for (const pkg of present) {
      if (pkg.device) {
        const dev = this.p.list(pkg.device.type).find((d) => d.props[pkg.device!.installedIn] === o.id);
        if (dev) devices.set(pkg.id, dev.id);
      }
    }
    const folderOf = (id: string, label: string, kind: 'device' | 'package' | 'folder', pkg?: DataPackageDef) => {
      let f = folders.get(id);
      if (!f) folders.set(id, (f = { label, kind, deviceId: pkg ? devices.get(pkg.id) : undefined, pkg, sub: new Map() }));
      return f;
    };
    // Packages in their order, with their own folder order.
    for (const pkg of present) {
      const mine = pkg.folders.map((f) => ({ ...f, properties: f.properties.filter((x) => placed.get(x)?.pkg === pkg.id && placed.get(x)?.folder === f.folder) })).filter((f) => f.properties.length);
      // Values moved in from a replaced package go directly in it.
      const moved = [...placed.entries()].filter(([x, w]) => w.pkg === pkg.id && w.folder === '' && !pkg.folders.some((f) => f.properties.includes(x))).map(([x]) => x);
      if (moved.length) mine.push({ folder: '', properties: moved });
      if (!mine.length) continue;
      const pf = folderOf(pkg.id, pkg.label, devices.has(pkg.id) ? 'device' : 'package', pkg);
      for (const f of mine) {
        const key = f.folder ? slugOf(f.folder) : '';
        const s = pf.sub.get(key) ?? { label: f.folder, props: [] };
        s.props.push(...f.properties);
        pf.sub.set(key, s);
      }
    }
    // The rest by who owns the value: identity and business data, platform status, other readings.
    for (const p of t.properties) {
      if (placed.has(p.id)) continue;
      const sor = p.systemOfRecord;
      const where = sor === 'erp' || sor === 'static' || sor === 'person' || p.id === 'name' || p.id === 'model' ? DETAILS : sor === 'platform' ? STATUS : READINGS;
      if (where !== DETAILS && empty(this.read(o, p))) continue;
      const f = folderOf(where, ROOT_FOLDERS[where], 'folder');
      const s = f.sub.get('') ?? { label: '', props: [] };
      s.props.push(p.id);
      f.sub.set('', s);
    }
    // Details first, then the devices, then status and other readings.
    const order = [DETAILS, ...present.map((x) => x.id), STATUS, READINGS];
    return { folders: new Map([...folders.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))) };
  }

  private pointNode(base: string, o: ObjectRecord, p: PropertyDef): TreeNode {
    const v = this.read(o, p);
    return { path: `${base}/${p.id}`, label: p.label, kind: 'point', objectId: o.id, property: p.id, hasChildren: false, level: this.pointLevel(o, p, v), value: this.show(p, v), unit: empty(v) ? undefined : p.unit };
  }

  /** Worst status of a list of values of one object. */
  private worstOf(o: ObjectRecord, ids: string[]) {
    const t = this.typeOf(o.type)!;
    let w: Level | undefined;
    for (const id of ids) {
      const p = t.properties.find((x) => x.id === id);
      if (p) w = worst(w, this.pointLevel(o, p, this.read(o, p)));
      if (w === 'alarm') break;
    }
    return w;
  }

  private objectLevel(o: ObjectRecord) {
    const t = this.typeOf(o.type)!;
    return this.worstOf(o, t.properties.map((p) => p.id));
  }

  private objectNode(base: string, o: ObjectRecord, t: ObjectTypeDef): TreeNode {
    const shown = typeof o.props.displayId === 'string' && o.props.displayId ? o.props.displayId : o.id;
    const name = typeof o.props.name === 'string' && o.props.name && o.props.name !== o.id ? o.props.name : undefined;
    const model = t.kindProperty ? o.props[t.kindProperty] : undefined;
    return { path: `${base}/${encodeURIComponent(o.id)}`, label: shown, sub: name ?? (typeof model === 'string' ? model : undefined), kind: t.category === 'Devices' ? 'device' : 'object', icon: t.icon, objectId: o.id, hasChildren: true, level: this.objectLevel(o) };
  }

  /** The nodes inside a folder ('' = the top). */
  children(path: string): TreeNode[] {
    const seg = path ? path.split('/').map(decodeURIComponent) : [];
    const types = this.types();
    if (seg.length === 0) {
      const cats = new Map<string, ObjectTypeDef[]>();
      for (const t of types) cats.set(this.categoryOf(t), [...(cats.get(this.categoryOf(t)) ?? []), t]);
      return [...cats.entries()]
        .filter(([, ts]) => ts.some((t) => this.p.list(t.id).length))
        .map(([c, ts]) => {
          let level: Level | undefined;
          let n = 0;
          for (const t of ts) for (const o of this.p.list(t.id)) (n++, (level = worst(level, this.objectLevel(o))));
          return { path: slugOf(c), label: c, kind: 'category' as const, hasChildren: true, count: n, level, sub: `${n} item${n === 1 ? '' : 's'}` };
        });
    }
    const cat = seg[0];
    const inCat = types.filter((t) => slugOf(this.categoryOf(t)) === cat);
    if (seg.length === 1)
      return inCat
        .filter((t) => this.p.list(t.id).length)
        .map((t) => {
          const list = this.p.list(t.id);
          let level: Level | undefined;
          for (const o of list) level = worst(level, this.objectLevel(o));
          return { path: `${cat}/${t.id}`, label: t.plural, kind: 'type' as const, icon: t.icon, hasChildren: true, count: list.length, level, sub: `${list.length}` };
        });
    const t = inCat.find((x) => x.id === seg[1]);
    if (!t) return [];
    const typeBase = `${cat}/${t.id}`;
    if (seg.length === 2) return [...this.p.list(t.id)].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })).map((o) => this.objectNode(typeBase, o, t));
    const o = this.p.get(seg[2]);
    if (!o || o.type !== t.id) return [];
    const objBase = `${typeBase}/${encodeURIComponent(o.id)}`;
    const lay = this.layout(o);
    const prop = (id: string) => t.properties.find((p) => p.id === id)!;
    if (seg.length === 3)
      return [...lay.folders.entries()].map(([id, f]) => {
        const ids = [...f.sub.values()].flatMap((s) => s.props);
        const n = ids.length;
        const dev = f.deviceId ? this.p.get(f.deviceId) : undefined;
        return { path: `${objBase}/${id}`, label: f.label, kind: f.kind, objectId: dev?.id ?? o.id, hasChildren: true, count: n, level: this.worstOf(o, ids), sub: dev ? `${dev.id}` : `${n} value${n === 1 ? '' : 's'}` };
      });
    const f = lay.folders.get(seg[3]);
    if (!f) return [];
    const fBase = `${objBase}/${seg[3]}`;
    if (seg.length === 4) {
      const out: TreeNode[] = [];
      for (const [key, s] of f.sub) {
        if (key === '') continue;
        out.push({ path: `${fBase}/${key}`, label: s.label, kind: 'folder', objectId: o.id, hasChildren: true, count: s.props.length, level: this.worstOf(o, s.props), sub: `${s.props.length} value${s.props.length === 1 ? '' : 's'}` });
      }
      for (const id of f.sub.get('')?.props ?? []) out.push(this.pointNode(fBase, o, prop(id)));
      return out;
    }
    const s = f.sub.get(seg[4]);
    if (!s || seg.length > 5) return [];
    return s.props.map((id) => this.pointNode(`${fBase}/${seg[4]}`, o, prop(id)));
  }

  /** One node and its own properties (the details pane). */
  info(path: string): NodeInfo | null {
    const seg = path.split('/');
    const parent = seg.slice(0, -1).join('/');
    const node = path ? this.children(parent).find((n) => n.path === path) : undefined;
    if (!node) return null;
    if (node.kind === 'category' || node.kind === 'type') {
      const t = node.kind === 'type' ? this.typeOf(seg[1]) : undefined;
      const kids = this.children(path);
      const alarm = kids.filter((k) => k.level === 'alarm').length;
      const warn = kids.filter((k) => k.level === 'warn').length;
      return {
        node,
        description: t?.description,
        fields: [
          { label: node.kind === 'type' ? 'Objects' : 'Types', value: String(kids.length) },
          ...(node.kind === 'category' ? [{ label: 'Objects', value: String(node.count ?? 0) }] : []),
          { label: 'In alarm', value: String(alarm), level: alarm ? ('alarm' as const) : undefined },
          { label: 'Needs attention', value: String(warn), level: warn ? ('warn' as const) : undefined },
        ],
      };
    }
    const o = node.objectId ? this.p.get(node.objectId) : undefined;
    if (!o) return { node, fields: [] };
    const t = this.typeOf(o.type)!;
    const openAlerts = this.p.list('alert').filter((a) => a.props.status === 'open' && a.props.entityId === o.id).length;
    if (node.kind === 'point') {
      const p = t.properties.find((x) => x.id === node.property)!;
      const lin = this.p.lineage(o.id, p.id);
      const feed = lin?.feeds[0];
      const limits = p.thresholds ? `${p.thresholds.direction === 'below' ? 'below' : 'above'} ${p.thresholds.warn} warn · ${p.thresholds.alarm} alarm` : undefined;
      return {
        node,
        description: p.description,
        updatedAt: o.updatedAt,
        fields: [
          { label: 'Value', value: node.value ?? '—', unit: node.unit, level: node.level },
          ...(limits ? [{ label: 'Limits', value: limits, unit: p.unit }] : []),
          { label: 'Source', value: p.derive ? `Calculated (${p.derive})` : feed ? `${feed.source.label} › ${feed.stream.label} › ${feed.expr ? `${feed.from} = ${feed.expr}` : feed.from}` : 'No source writes it yet' },
          { label: 'Owned by', value: { sensor: 'Sensor', erp: 'ERP / business system', platform: 'Platform', person: 'People', derived: 'Calculated', static: 'Set once' }[p.systemOfRecord ?? 'sensor'] ?? String(p.systemOfRecord) },
          { label: 'Type', value: `${p.type}${p.unit ? ` · ${p.unit}` : ''}` },
          { label: 'Id', value: `${o.id}.${p.id}` },
        ],
      };
    }
    // An object, a device, or a folder of one: the object's (or device's) own identity, then what is inside.
    const kids = this.children(path);
    const inside = { label: 'Contains', value: kids.map((k) => k.label).slice(0, 6).join(', ') + (kids.length > 6 ? ` +${kids.length - 6}` : '') };
    if (node.kind === 'folder' || node.kind === 'package') return { node, description: node.kind === 'package' ? this.layout(o).folders.get(seg[3])?.pkg?.description : undefined, fields: [inside, { label: 'Of', value: o.id }] };
    const card = this.p.describe(o.id);
    const own = t.properties.filter((p) => p.systemOfRecord === 'erp' || p.systemOfRecord === 'static' || p.id === 'name' || p.id === 'model' || t.category === 'Devices');
    return {
      node,
      description: t.description,
      updatedAt: o.updatedAt,
      openAlerts,
      fields: [
        { label: 'Type', value: t.label },
        ...(card?.zone ? [{ label: 'Area', value: card.zone }] : []),
        ...(card?.status ? [{ label: 'Status', value: card.status, level: card.statusLevel }] : []),
        ...own.filter((p) => !empty(this.read(o, p))).map((p) => ({ label: p.label, value: this.show(p, this.read(o, p)), unit: p.unit })),
        ...this.networkPath(o),
        { label: 'Open alerts', value: String(openAlerts), level: openAlerts ? ('warn' as const) : undefined },
        inside,
      ],
    };
  }

  /**
   * Its path to the core network, by following `uplink` (the next hop: the
   * radio or switch a device is on, the link a node rides, a link's upstream
   * end). A hop that is down or cut off is marked.
   */
  hopsOf(objectId: string): string[] {
    const out: string[] = [];
    for (let at = this.p.get(objectId); at && out.length < 20; ) {
      out.push(at.id);
      const up = at.props.uplink;
      at = typeof up === 'string' && up && !out.includes(up) ? this.p.get(up) : undefined;
    }
    return out;
  }

  private networkPath(o: ObjectRecord): NodeInfo['fields'] {
    if (typeof o.props.uplink !== 'string' || !o.props.uplink) return [];
    const hops = this.hopsOf(o.id);
    const bad = hops.find((h) => h !== o.id && ['down', 'unreachable'].includes(String(this.p.get(h)?.props.status)));
    const shown = hops.map((h) => (['down'].includes(String(this.p.get(h)?.props.status)) ? `${h} (down)` : h)).join(' → ');
    return [{ label: 'Path to core', value: shown, level: bad ? 'alarm' : undefined }];
  }

  /** The path of an object (to open the browser at it). */
  pathOf(objectId: string): string | null {
    const o = this.p.get(objectId);
    const t = o && this.typeOf(o.type);
    return t ? `${slugOf(this.categoryOf(t))}/${t.id}/${encodeURIComponent(o!.id)}` : null;
  }

  /** The object and property a value's path points to. */
  resolve(path: string): { objectId: string; property?: string } | null {
    const seg = path.split('/').map(decodeURIComponent);
    if (seg.length < 3) return null;
    const o = this.p.get(seg[2]);
    if (!o) return null;
    if (seg.length === 3) return { objectId: o.id };
    const last = seg[seg.length - 1];
    const t = this.typeOf(o.type)!;
    return t.properties.some((p) => p.id === last) && seg.length >= 5 ? { objectId: o.id, property: last } : { objectId: o.id };
  }

  /** Values whose label or path matches the text, for search (up to `limit`). */
  search(text: string, limit = 40): TreeNode[] {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    const out: TreeNode[] = [];
    const words = q.split(/[\s/]+/).filter(Boolean);
    const walk = (path: string, trail: string) => {
      for (const n of this.children(path)) {
        if (out.length >= limit) return;
        const t = `${trail}/${n.label} ${n.path}`.toLowerCase();
        if (n.kind === 'point' || n.kind === 'object') {
          if (words.every((w) => t.includes(w))) out.push({ ...n, trail: trail.split('/').filter(Boolean).join(' › ') });
        }
        if (n.hasChildren && n.kind !== 'point') walk(n.path, `${trail}/${n.label}`);
      }
    };
    walk('', '');
    return out;
  }
}
