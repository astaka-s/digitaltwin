import type { ObjectTypeDef, PackageDef, PropertyDef, PublishedVersion, SourceDef } from '@platform/contracts';

/**
 * Storage port for definitions. The demo uses the browser (localStorage plus a
 * BroadcastChannel so the Studio and Vision tabs see each other's changes);
 * a server adapter (Supabase, Postgres, Git) implements the same interface.
 */
export interface RegistryStorage {
  load(): { versions: PublishedVersion[]; draft: PackageDef | null } | null;
  saveVersions(versions: PublishedVersion[]): void;
  saveDraft(draft: PackageDef | null): void;
  /** Called when another tab or client changed the stored definitions. */
  onExternalChange(cb: () => void): () => void;
}

export class MemoryRegistryStorage implements RegistryStorage {
  private state: { versions: PublishedVersion[]; draft: PackageDef | null } | null = null;
  load() {
    return this.state;
  }
  saveVersions(versions: PublishedVersion[]) {
    this.state = { versions, draft: this.state?.draft ?? null };
  }
  saveDraft(draft: PackageDef | null) {
    this.state = { versions: this.state?.versions ?? [], draft };
  }
  onExternalChange() {
    return () => {};
  }
}

export class BrowserRegistryStorage implements RegistryStorage {
  private key: string;
  private channel: BroadcastChannel | null;

  constructor(workspace: string) {
    this.key = `platform.registry.${workspace}`;
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(this.key) : null;
  }

  load() {
    try {
      const raw = localStorage.getItem(this.key);
      return raw ? (JSON.parse(raw) as { versions: PublishedVersion[]; draft: PackageDef | null }) : null;
    } catch {
      return null;
    }
  }

  private write(patch: Partial<{ versions: PublishedVersion[]; draft: PackageDef | null }>) {
    const cur = this.load() ?? { versions: [], draft: null };
    try {
      localStorage.setItem(this.key, JSON.stringify({ ...cur, ...patch }));
    } catch {
      /* storage full or blocked: the in-memory copy still works for this tab */
    }
    this.channel?.postMessage('changed');
  }

  /** A cheap fingerprint of what is stored: changes whenever a version or the draft is saved. */
  private latest(): string {
    try {
      const raw = localStorage.getItem(this.key) ?? '';
      return `${raw.length}:${raw.slice(-64)}`;
    } catch {
      return '';
    }
  }

  saveVersions(versions: PublishedVersion[]) {
    // Keep the 30 most recent versions in the browser.
    this.write({ versions: versions.slice(-30) });
  }

  saveDraft(draft: PackageDef | null) {
    this.write({ draft });
  }

  onExternalChange(cb: () => void) {
    const onMsg = () => cb();
    // The channel is the fast path; the storage event and a slow check catch a missed message.
    const onStorage = (e: StorageEvent) => e.key === this.key && cb();
    let last = this.latest();
    const poll = setInterval(() => {
      const v = this.latest();
      if (v !== last) {
        last = v;
        cb();
      }
    }, 5000);
    this.channel?.addEventListener('message', onMsg);
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
    return () => {
      this.channel?.removeEventListener('message', onMsg);
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
      clearInterval(poll);
    };
  }
}

/**
 * The published definitions of one workspace: a list of immutable versions,
 * the newest of which is live, plus an optional draft being edited.
 */
export class Registry {
  private versions: PublishedVersion[] = [];
  private draftDef: PackageDef | null = null;
  private listeners = new Set<() => void>();
  private typeIndex = new Map<string, ObjectTypeDef>();

  constructor(
    private storage: RegistryStorage,
    /** Used when the workspace has never been published (first run). */
    private seed: PackageDef,
  ) {
    this.reload();
    storage.onExternalChange(() => {
      this.reload();
      this.emit();
    });
  }

  private reload() {
    const s = this.storage.load();
    const untouched = s?.versions.length === 1 && s.versions[0].publishedBy === 'system';
    if (s?.versions.length && !(untouched && s.versions[0].definition.version !== this.seed.version)) {
      // Stored definitions win: once anyone has published, they are the client's.
      this.versions = s.versions.map((v) => ({ ...v, definition: withNewSections(v.definition, this.seed) }));
      this.draftDef = s.draft && withNewSections(s.draft, this.seed);
    } else {
      // First run, or a newer package release over an install nobody has edited.
      this.versions = [{ version: 1, publishedAt: Date.now(), publishedBy: 'system', note: `Installed package ${this.seed.name} ${this.seed.version}`, definition: this.seed }];
      this.draftDef = s?.draft ?? null;
      this.storage.saveVersions(this.versions);
    }
    this.index();
  }

  private index() {
    this.typeIndex = new Map(this.current.definition.objectTypes.map((t) => [t.id, t]));
  }

  get current(): PublishedVersion {
    return this.versions[this.versions.length - 1];
  }

  get definition(): PackageDef {
    return this.current.definition;
  }

  history(): readonly PublishedVersion[] {
    return this.versions;
  }

  get draft(): PackageDef | null {
    return this.draftDef;
  }

  objectType(id: string): ObjectTypeDef | undefined {
    return this.typeIndex.get(id);
  }

  setDraft(def: PackageDef | null) {
    this.draftDef = def;
    this.storage.saveDraft(def);
    this.emit();
  }

  publish(def: PackageDef, note: string, by: string): PublishedVersion {
    const v: PublishedVersion = { version: this.current.version + 1, publishedAt: Date.now(), publishedBy: by, note, definition: def };
    this.versions = [...this.versions, v];
    this.draftDef = null;
    this.storage.saveVersions(this.versions);
    this.storage.saveDraft(null);
    this.index();
    this.emit();
    return v;
  }

  /** Publish an earlier version's definition again, as a new version. */
  rollback(version: number, by: string) {
    const old = this.versions.find((v) => v.version === version);
    if (!old) throw new Error(`Version ${version} not found`);
    return this.publish(old.definition, `Rolled back to version ${version}`, by);
  }

  /** Start again from the package as shipped. */
  reinstall(by: string) {
    return this.publish(this.seed, `Reinstalled package ${this.seed.name} ${this.seed.version}`, by);
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

/**
 * Definitions saved before a section existed (cameras and video analytics came
 * in a later release) get that section from the package, with what it needs:
 * its twin types and sources. Anything the client already has is kept.
 */
export function withNewSections(d: PackageDef, seed: PackageDef): PackageDef {
  let out = splitSources(d, seed);
  if (d.cameras === undefined && seed.cameras) {
    const needSources = new Set((seed.vaEngines ?? []).map((e) => e.source));
    out = {
      ...out,
      cameras: seed.cameras,
      vaEngines: seed.vaEngines,
      objectTypes: [...out.objectTypes, ...seed.objectTypes.filter((t) => t.id === 'camera' && !out.objectTypes.some((x) => x.id === t.id))],
      sources: [...out.sources, ...seed.sources.filter((x) => needSources.has(x.id) && !out.sources.some((y) => y.id === x.id))],
    };
  }
  if (out.site === undefined && seed.site) out = { ...out, site: seed.site };
  if (out.operations === undefined && seed.operations) out = { ...out, operations: seed.operations };
  // Data browser: built-in folders and categories, for definitions published before they existed.
  if (out.dataPackages === undefined && seed.dataPackages) out = { ...out, dataPackages: seed.dataPackages };
  if (out.objectTypes.some((t) => t.category === undefined && seed.objectTypes.some((x) => x.id === t.id && x.category)))
    out = { ...out, objectTypes: out.objectTypes.map((t) => (t.category === undefined ? { ...t, category: seed.objectTypes.find((x) => x.id === t.id)?.category } : t)) };
  out = withSection(out, seed, 'Network', ['uplink', 'netOnline', 'netRssi']);
  // Kits and the part types they use, for definitions saved before kits existed.
  if (seed.kits?.length && !out.kits) {
    const need = new Set(seed.kits.flatMap((k) => [...k.parts.map((p) => p.type), ...k.appliesTo]));
    out = { ...out, kits: seed.kits, objectTypes: byId(out.objectTypes, seed.objectTypes.filter((t) => need.has(t.id))) };
  }
  // KPI cards: how a KPI shows (sub-line, gauge, roles…), for KPIs saved before cards were described in the definition.
  const SHOW = ['valueExpr', 'sub', 'about', 'planGauge', 'warnWhen', 'alarmWhen', 'roles'] as const;
  if (out.kpis.length && out.kpis.every((k) => SHOW.every((f) => k[f] === undefined)) && seed.kpis.some((k) => SHOW.some((f) => k[f] !== undefined)))
    out = {
      ...out,
      kpis: out.kpis.map((k) => {
        const s = seed.kpis.find((x) => x.id === k.id);
        return s ? { ...k, ...Object.fromEntries(SHOW.filter((f) => s[f] !== undefined).map((f) => [f, s[f]])) } : k;
      }),
    };
  out = withNewStreams(out, seed);
  out = withNewInterfaceLists(out, seed);
  // What calculated values are worked out from (for lineage), for definitions saved before it was described.
  const inputsOf = (t: string, p: PropertyDef) => (p.derive && !p.inputs ? seed.objectTypes.find((x) => x.id === t)?.properties.find((x) => x.id === p.id && x.derive === p.derive)?.inputs : undefined);
  if (out.objectTypes.some((t) => t.properties.some((p) => inputsOf(t.id, p))))
    out = { ...out, objectTypes: out.objectTypes.map((t) => (t.properties.some((p) => inputsOf(t.id, p)) ? { ...t, properties: t.properties.map((p) => (inputsOf(t.id, p) ? { ...p, inputs: inputsOf(t.id, p) } : p)) } : t)) };
  // The site's name and time zone, for definitions saved before they existed.
  if (out.site && seed.site && out.site.name === undefined && seed.site.name) out = { ...out, site: { ...out.site, name: seed.site.name, timeZone: out.site.timeZone ?? seed.site.timeZone } };
  return out;
}

/**
 * A package source that was split in a later release (the one demo simulator
 * became one source per site system): a saved definition gets the new
 * sources, each taking its streams and pipelines from the old one with the
 * client's edits kept. The old source keeps what is still its own.
 */
function splitSources(d: PackageDef, seed: PackageDef): PackageDef {
  let out = d;
  for (const ns of seed.sources) {
    if (out.sources.some((x) => x.id === ns.id)) continue;
    const ids = new Set(ns.streams.map((x) => x.id));
    const old = out.sources.find((x) => x.connector === ns.connector && seed.sources.some((y) => y.id === x.id) && x.streams.some((st) => ids.has(st.id)));
    if (!old) continue;
    const kept = old.streams.filter((st) => !ids.has(st.id));
    const oldSeed = seed.sources.find((y) => y.id === old.id)!;
    const moved: SourceDef = {
      ...ns,
      enabled: old.enabled,
      settings: old.settings,
      streams: ns.streams.map((st) => old.streams.find((x) => x.id === st.id) ?? st),
    };
    const types = new Set(out.objectTypes.map((t) => t.id));
    out = {
      ...out,
      sources: out.sources.flatMap((x) => (x.id === old.id ? [moved, { ...x, label: oldSeed.label, owner: oldSeed.owner, location: oldSeed.location, streams: kept }] : [x])),
      mappings: [
        ...out.mappings.map((m) => (m.source === old.id && ids.has(m.stream) ? { ...m, source: ns.id } : m)),
        ...seed.mappings.filter((m) => m.source === ns.id && types.has(m.objectType) && !out.mappings.some((x) => x.id === m.id || (x.source === old.id && x.stream === m.stream))),
      ],
    };
  }
  return out;
}

/**
 * Streams a package source gained in a later release (e.g. GNSS on the
 * excavators and the wheel loader): a saved definition gets the stream, its
 * pipeline and the properties that pipeline fills, on twin types it already
 * has. Only streams whose pipeline it has never had; nothing it has is changed.
 */
function withNewStreams(d: PackageDef, seed: PackageDef): PackageDef {
  const add = seed.mappings.filter((m) => {
    const src = d.sources.find((x) => x.id === m.source);
    return src && !src.streams.some((x) => x.id === m.stream) && !d.mappings.some((x) => x.id === m.id) && d.objectTypes.some((t) => t.id === m.objectType) && seed.sources.find((x) => x.id === m.source)?.streams.some((x) => x.id === m.stream);
  });
  let out = d;
  if (add.length)
    out = {
      ...d,
      sources: d.sources.map((src) => {
        const ss = seed.sources.find((x) => x.id === src.id)!;
        const more = add.filter((m) => m.source === src.id).map((m) => ss.streams.find((x) => x.id === m.stream)!);
        return more.length ? { ...src, streams: [...src.streams, ...more.filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i)] } : src;
      }),
      mappings: [...d.mappings, ...add],
    };
  // Properties a package pipeline writes that the type does not have yet (new with that pipeline).
  const missing = (t: ObjectTypeDef) => {
    const st = seed.objectTypes.find((x) => x.id === t.id);
    if (!st) return [];
    const need = new Set(out.mappings.filter((m) => m.objectType === t.id && seed.mappings.some((x) => x.id === m.id)).flatMap((m) => m.fields.map((f) => f.property)));
    return st.properties.filter((p) => need.has(p.id) && !t.properties.some((x) => x.id === p.id));
  };
  if (out.objectTypes.some((t) => missing(t).length)) out = { ...out, objectTypes: out.objectTypes.map((t) => (missing(t).length ? { ...t, properties: [...t.properties, ...missing(t)] } : t)) };
  return out;
}

/**
 * A package interface whose property list changed in a later release (`formerly`):
 * a saved definition still on an earlier list gets the new one, and the package
 * types that implement it now (when they have its properties). An interface the
 * client edited matches no earlier list, so it is left alone; after the upgrade
 * it matches none either, so this runs once.
 */
function withNewInterfaceLists(d: PackageDef, seed: PackageDef): PackageDef {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const due = (seed.interfaces ?? []).filter((si) => {
    const mine = (d.interfaces ?? []).find((x) => x.id === si.id);
    return mine && !same(mine.properties, si.properties) && si.formerly?.some((f) => same(f, mine.properties));
  });
  if (!due.length) return d;
  const ids = new Set(due.map((i) => i.id));
  return {
    ...d,
    interfaces: (d.interfaces ?? []).map((i) => (ids.has(i.id) ? { ...i, properties: due.find((x) => x.id === i.id)!.properties, formerly: due.find((x) => x.id === i.id)!.formerly } : i)),
    objectTypes: d.objectTypes.map((t) => {
      const st = seed.objectTypes.find((x) => x.id === t.id);
      const add = due.filter((i) => st?.interfaces?.includes(i.id) && !t.interfaces?.includes(i.id) && i.properties.every((p) => t.properties.some((x) => x.id === p)));
      return add.length ? { ...t, interfaces: [...(t.interfaces ?? []), ...add.map((i) => i.id)] } : t;
    }),
  };
}

const byId = <T extends { id: string }>(have: T[] | undefined, add: T[] | undefined) => [...(have ?? []), ...(add ?? []).filter((x) => !(have ?? []).some((y) => y.id === x.id))];

/**
 * A whole new part of the seed (its types are in `category`) for a definition
 * published before it existed: the types, the properties it adds to existing
 * types (`props`), interfaces, links, packages, rules, and the seed source's
 * streams and mappings for it. Nothing already there is changed.
 */
function withSection(d: PackageDef, seed: PackageDef, category: string, props: string[]): PackageDef {
  const newTypes = seed.objectTypes.filter((t) => t.category === category && !d.objectTypes.some((x) => x.id === t.id));
  if (!newTypes.length || d.objectTypes.some((t) => t.category === category)) return d;
  const typeIds = new Set(newTypes.map((t) => t.id));
  const addProps = <T,>(mine: T[], theirs: T[], key: (x: T) => string) => [...mine, ...theirs.filter((x) => props.includes(key(x)) && !mine.some((y) => key(y) === key(x)))];
  const objectTypes = [
    ...d.objectTypes.map((t) => {
      const st = seed.objectTypes.find((x) => x.id === t.id);
      return st ? { ...t, properties: addProps(t.properties, st.properties, (p) => p.id) } : t;
    }),
    ...newTypes,
  ];
  const sources = d.sources.map((src) => {
    const ss = seed.sources.find((x) => x.id === src.id);
    if (!ss) return src;
    const streams = src.streams.map((st) => {
      const sst = ss.streams.find((x) => x.id === st.id);
      return sst ? { ...st, fields: addProps(st.fields, sst.fields, (f) => f.path) } : st;
    });
    return { ...src, streams: [...streams, ...ss.streams.filter((x) => !src.streams.some((y) => y.id === x.id) && seed.mappings.some((m) => m.source === src.id && m.stream === x.id && (typeIds.has(m.objectType) || m.fields.every((f) => props.includes(f.property)))))] };
  });
  const newStreams = new Set(sources.flatMap((s) => s.streams.map((x) => `${s.id}/${x.id}`)));
  const mappings = [
    ...d.mappings.map((m) => {
      const sm = seed.mappings.find((x) => x.id === m.id);
      return sm ? { ...m, fields: addProps(m.fields, sm.fields, (f) => f.property) } : m;
    }),
    ...seed.mappings.filter((m) => !d.mappings.some((x) => x.id === m.id) && newStreams.has(`${m.source}/${m.stream}`) && (typeIds.has(m.objectType) || m.fields.every((f) => props.includes(f.property)))),
  ];
  const isNew = (x: { objectType?: string; appliesTo?: string[]; from?: string; to?: string }, ifaces: Set<string>) => [x.objectType, x.from, x.to, ...(x.appliesTo ?? [])].some((v) => v && (typeIds.has(v) || ifaces.has(v)));
  const ifaces = new Set((seed.interfaces ?? []).filter((i) => !(d.interfaces ?? []).some((x) => x.id === i.id)).map((i) => i.id));
  return {
    ...d,
    objectTypes,
    interfaces: byId(d.interfaces, seed.interfaces),
    linkTypes: byId(d.linkTypes, (seed.linkTypes ?? []).filter((l) => isNew(l, ifaces) || props.includes(l.resolve.by === 'property' ? l.resolve.property : ''))),
    dataPackages: byId(d.dataPackages, (seed.dataPackages ?? []).filter((p) => isNew(p, ifaces) || p.folders.every((f) => f.properties.every((x) => props.includes(x))))),
    rules: byId(d.rules, (seed.rules ?? []).filter((r) => isNew(r, ifaces))),
    sources,
    mappings,
  };
}
