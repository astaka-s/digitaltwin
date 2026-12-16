import type { ActionTypeDef, AuditEntry, Envelope, ObjectRecord, OutboxItem, PackageDef, RuleDef, SourceStatus, ValueExpr } from '@platform/contracts';
import { ObjectStore } from './objectStore';
import { MappingEngine, siteFn } from './mapping';
import { ObjectTree } from './tree';
import { ConnectorHost, noEnv, type Connector, type ConnectorEnv } from './connectors';
import { Registry, type RegistryStorage } from './registry';
import { lineageOf, type Lineage } from './lineage';
import { namedObjects } from './named';
import { VideoAnalytics } from './video';
import { GeofenceMonitor } from './geofences';
import { AgentHub } from './agents';
import { fillMessage, RulesEngine } from './rules';
import { Historian, type HistorianStorage } from './historian';
import { MemoryEditsStorage, ObjectEdits, type EditsStorage, type ObjectEdit } from './edits';
import { coerce } from './mapping';
import { MemoryOutboxStorage, Outbox, OUTBOX_STATE_LABELS, resolveErpSources, type OutboxStorage } from './outbox';
import { ERP_OPERATIONS, renderTemplate, resultOf } from './erpOps';
import { describeObject, type FunctionContext, type ObjectCard, type PackageFunction } from './describe';
import { Relations, type Health, type Place } from './relations';
import { STALE_AFTER_MS } from './kinds';

export interface PlatformOptions {
  /** Package installed when the workspace has never been published. */
  seed: PackageDef;
  storage: RegistryStorage;
  connectors: Connector[];
  functions: Record<string, PackageFunction>;
  /** Who is acting (shown in the audit log). */
  actor?: string;
  /** Secrets and uploaded files the connectors may read. */
  env?: ConnectorEnv;
  /** Workspace id (for the agent relay). */
  workspace?: string;
  /** Where ERP write-back requests are kept (default: memory). */
  outbox?: OutboxStorage;
  /** Where people's edits to objects are kept (default: memory). */
  edits?: EditsStorage;
  /** Where the historian saves past values (default: memory only, lost on restart). */
  history?: HistorianStorage;
}

/** One property in the object editor: its value, who owns it, what feeds it, and whether a person may set it. */
export interface EditableProperty {
  id: string;
  label: string;
  type: string;
  unit?: string;
  enum?: { value: string; label: string }[];
  value: unknown;
  owner: string;
  /** Sources whose mappings write it (labels). */
  feeds: string[];
  pinned?: ObjectEdit;
  /** What sources last sent while it was pinned. */
  sourceValue?: unknown;
  /** Why it cannot be edited here. */
  locked?: string;
}

export interface EditInfo {
  id: string;
  displayId: string;
  type: string;
  typeLabel: string;
  zoneProperty?: string;
  nameProperty?: string;
  properties: EditableProperty[];
}

export interface ActionResult {
  ok: boolean;
  message?: string;
  audit: AuditEntry;
}

let auditSeq = 0;

/**
 * One running platform: published definitions, connectors producing records,
 * mappings turning them into objects, actions changing objects, and an audit
 * log. The same runtime runs in the browser for the demo and on a server or
 * on-site agent for real sites.
 */
export class Platform {
  readonly registry: Registry;
  readonly objects = new ObjectStore();
  readonly sources: ConnectorHost;
  readonly mapping: MappingEngine;
  /** Detections from video-analytics engines → records, alerts and camera counters. */
  readonly video: VideoAnalytics;
  /** Vehicles and machines against the site's geofences → alerts. */
  readonly geofences: GeofenceMonitor;
  /** On-site agents, through the relay (started by the runtime that owns the workspace). */
  readonly agents: AgentHub;
  readonly audit: AuditEntry[] = [];
  /** Requests to ERP and maintenance systems (write-back), with approval and retries. */
  readonly outbox: Outbox;
  /** People's edits to objects (pinned values, renamed areas). */
  readonly edits: ObjectEdits;
  /** Conditions on objects → alerts (definition rules). */
  readonly rules: RulesEngine;
  /** Past values of twins' numbers. */
  readonly historian: Historian;
  /** Runtime clock in seconds (advances with tick, stops when paused). */
  time = 0;
  actor: string;
  private fns: Record<string, PackageFunction>;
  private actionListeners = new Set<(a: AuditEntry) => void>();
  private recordListeners = new Set<(e: Envelope) => void>();
  readonly ctx: FunctionContext;

  constructor(o: PlatformOptions) {
    this.actor = o.actor ?? 'operator';
    this.fns = o.functions;
    this.registry = new Registry(o.storage, o.seed);
    this.mapping = new MappingEngine(this.objects);
    this.video = new VideoAnalytics(this.objects);
    this.geofences = new GeofenceMonitor(this.objects);
    this.rules = new RulesEngine(this.objects);
    this.historian = new Historian(this.objects);
    if (o.history) void this.historian.persist(o.history);
    this.sources = new ConnectorHost((e) => {
      this.mapping.apply(e);
      this.video.handle(e);
      for (const l of this.recordListeners) l(e);
    }, o.env ?? noEnv);
    for (const c of o.connectors) this.sources.register(c);
    this.sources.objects = { get: (id) => this.objects.get(id), list: (t) => this.objects.list(t) };
    this.sources.remoteRunner = true;
    const env = o.env ?? noEnv;
    this.agents = new AgentHub(this.sources, o.workspace ?? 'default', (n) => env.secret(n));
    this.outbox = new Outbox(o.outbox ?? new MemoryOutboxStorage(), {
      system: (id) => this.definition.integrations?.erpSystems?.find((x) => x.id === id),
      resultOf: (it, body) => resultOf(it.operation, body, it.resultPath),
      audit: (action, it, actor, ok, message) => this.record(actor, action, { item: it.id, actionId: it.actionId, system: it.system }, [it.target], ok, message),
    });
    this.edits = new ObjectEdits(o.edits ?? new MemoryEditsStorage());
    this.mapping.overlay = (id, type, props) => this.edits.overlay(id, props, this.registry.objectType(type)?.zoneProperty ?? 'zone');
    this.edits.subscribe(() => this.applyEdits());
    // A rule's next steps run on each alert it opens, after the change that opened it is out.
    this.rules.onOpened((rule, alert) => {
      if (rule.then?.length) queueMicrotask(() => this.runSteps(rule, alert.id));
    });
    // The request's progress and the ERP's number show on the object it is about.
    this.outbox.subscribe((items) => this.syncOutbox(items));
    const store = this.objects;
    const self = this;
    this.ctx = {
      get: (id) => store.get(id),
      list: (t) => store.list(t),
      get time() {
        return self.time;
      },
    };
    this.applyDefinitions();
    this.applyEdits();
    // Definitions published elsewhere (the Studio) take effect without a reload.
    this.registry.subscribe(() => this.applyDefinitions());
  }

  private applied = 0;
  private applyDefinitions() {
    const cur = this.registry.current;
    if (cur.version === this.applied) return;
    // Objects the last version named and this one does not (a truck removed in the Studio) go.
    const before = this.appliedDef ? namedObjects(this.appliedDef) : [];
    const now = new Set(namedObjects(cur.definition).map((o) => `${o.type}/${o.id}`));
    const gone = before.filter((o) => !now.has(`${o.type}/${o.id}`) && this.objects.get(o.id)?.type === o.type);
    this.applied = cur.version;
    this.appliedDef = cur.definition;
    this.mapping.site = siteFn(cur.definition.site?.crs);
    this.relations = new Relations(cur.definition);
    const rel = this.relations;
    this.mapping.links = { identity: (v) => rel.identity(v), hostOf: (id) => rel.hostOf(id) };
    this.mapping.load(cur.definition.mappings, cur.definition.objectTypes, cur.definition.interfaces, cur.definition.sources);
    this.video.load(cur.definition);
    this.geofences.load(cur.definition);
    this.rules.load(cur.definition);
    this.historian.load(cur.definition);
    this.objects.holdFlush = true;
    this.sources.sync(resolveErpSources(cur.definition));
    this.agents.load(cur.definition);
    for (const o of gone) this.objects.remove(o.id);
    this.applyRegister(cur.definition);
    this.objects.holdFlush = false;
    this.objects.flush();
  }
  private appliedDef: PackageDef | null = null;

  /**
   * Objects of the register exist from the start, with their name and
   * attributes. A published version sets those values again (the register is
   * where people keep them); live data keeps its own properties.
   */
  private applyRegister(def: PackageDef) {
    for (const o of def.objects ?? []) {
      if (!def.objectTypes.some((t) => t.id === o.type)) continue;
      const cur = this.objects.get(o.id);
      if (cur && cur.type !== o.type) continue;
      const vals: Record<string, unknown> = { ...(o.attributes ?? {}) };
      if (o.name) vals.name = o.name;
      const changed = !cur || Object.entries(vals).some(([k, v]) => JSON.stringify(cur.props[k]) !== JSON.stringify(v));
      if (!changed) continue;
      const at = cur?.updatedAt;
      const rec = this.objects.upsert(o.type, o.id, vals);
      // Setting fixed details is not a new reading: the object's "last change" stays its data's.
      if (at !== undefined) rec.updatedAt = at;
      else rec.updatedAt = 0;
    }
  }

  get definition() {
    return this.registry.definition;
  }

  /** Advance connectors that simulate or poll, then publish the batch of object changes. */
  tick(dt: number) {
    this.time += dt;
    this.objects.holdFlush = true;
    this.sources.tick(dt);
    this.objects.holdFlush = false;
    this.objects.flush();
    const now = Date.now();
    if (now - this.rulesAt >= 1000) {
      this.rulesAt = now;
      this.rules.tick();
      this.objects.flush();
    }
  }
  private rulesAt = 0;

  get(id: string): ObjectRecord | undefined {
    return this.objects.get(id);
  }

  list(type: string) {
    return this.objects.list(type);
  }

  /** How registered objects relate (rebuilt with each published version). */
  relations = new Relations({ objects: [], objectTypes: [] });

  /**
   * Whether an object works: down when it says so (online false, status
   * down / offline / fault) or its data stopped (nothing for 2 min);
   * unknown before its first data.
   */
  health(id: string, now = Date.now()): Health {
    const o = this.objects.get(id);
    if (!o || !o.updatedAt) return 'unknown';
    const p = o.props;
    if (p.online === false || p.reachable === false) return 'down';
    for (const k of ['status', 'state', 'linkState']) if (typeof p[k] === 'string' && /^(down|offline|off|fault|failed|dead|unreachable)$/i.test(p[k] as string)) return 'down';
    return now - o.updatedAt > STALE_AFTER_MS ? 'down' : 'up';
  }

  /** Why an object is down: the furthest-up down objects on its data and power paths. */
  rootCause(id: string): string[] {
    return this.relations.rootCause(id, (x) => this.health(x));
  }

  /** What stops working when this object does. */
  impact(id: string): string[] {
    return this.relations.impact(id);
  }

  /** Parts installed in a host, and how they are doing. */
  parts(host: string) {
    return { ids: this.relations.parts(host), ...this.relations.rollup(host, (x) => this.health(x)) };
  }

  /** Where an object stands: its own pin, or its host's place plus its mount. */
  placeOf(id: string): Place | undefined {
    return this.relations.placeOf(id, this.definition.site?.pins ?? []);
  }

  /** A property value, computing derived properties. */
  read(id: string, prop: string): unknown {
    const o = this.objects.get(id);
    if (!o) return undefined;
    const p = this.registry.objectType(o.type)?.properties.find((x) => x.id === prop);
    if (p?.derive) return this.fns[p.derive]?.(o, this.ctx);
    return o.props[prop];
  }

  describe(id: string): ObjectCard | null {
    const o = this.objects.get(id);
    const t = o && this.registry.objectType(o.type);
    return o && t ? describeObject(o, t, this.fns, this.ctx) : null;
  }

  /** Where an object's property value comes from, with live source health and pipeline counters. */
  lineage(id: string, prop: string): Lineage | null {
    const o = this.objects.get(id);
    if (!o) return null;
    return lineageOf(this.definition, o.type, prop, { sources: this.sourceStatus(), pipelines: Object.fromEntries(this.mapping.stats) });
  }

  /** The twin as folders and values (data browser). */
  readonly tree = new ObjectTree(this);

  fn(id: string) {
    return this.fns[id];
  }

  /** The package functions (derived values, status levels). */
  get functions() {
    return this.fns;
  }

  sourceStatus(): SourceStatus[] {
    return this.sources.statuses();
  }

  /** Connector-specific command, e.g. the demo simulator's fault injection. */
  command(sourceId: string, name: string, args?: unknown) {
    return this.sources.command(sourceId, name, args);
  }

  private record(actor: string, action: string, params: Record<string, unknown>, objectIds: string[], ok: boolean, message?: string): AuditEntry {
    const entry: AuditEntry = { id: `ACT-${Date.now().toString(36)}-${++auditSeq}`, ts: Date.now(), actor, action, params, objectIds, ok, message };
    this.audit.push(entry);
    if (this.audit.length > 500) this.audit.shift();
    for (const l of this.actionListeners) l(entry);
    return entry;
  }

  /** Whether an object is of a type, or of a type with that interface. */
  is(o: ObjectRecord, typeOrInterface: string) {
    return o.type === typeOrInterface || !!this.registry.objectType(o.type)?.interfaces?.includes(typeOrInterface);
  }

  /** The object a target links to (an alert's equipment), through the first property link of its type. */
  linkedOf(o: ObjectRecord): ObjectRecord | undefined {
    const t = this.registry.objectType(o.type);
    for (const l of this.definition.linkTypes) {
      if (l.resolve.by !== 'property' || !(l.from === o.type || t?.interfaces?.includes(l.from))) continue;
      const other = this.objects.get(String(o.props[l.resolve.property] ?? ''));
      if (other) return other;
    }
    return undefined;
  }

  /** The request an action would send, without sending it (for previews and for apply). */
  writeBackRequest(def: ActionTypeDef, params: Record<string, unknown>, actor: string, target: ObjectRecord) {
    const wb = def.writeBack!;
    const sys = this.definition.integrations?.erpSystems?.find((x) => x.id === wb.system);
    if (!sys) return { error: `ERP system ${wb.system} is not defined.` };
    if (!sys.enabled) return { error: `${sys.label} is switched off.` };
    const link = this.linkedOf(target);
    const r = renderTemplate(wb.body, { param: params, target: { id: target.id, ...target.props }, link: link && { id: link.id, ...link.props }, actor, now: Date.now() });
    if (r.error) return { error: r.error };
    if (r.missing.length) return { error: `No value for ${r.missing.join(', ')}${r.missing.some((m) => m.startsWith('link.')) ? ` (${link ? `on ${link.id}` : 'nothing is linked to this object'})` : ''}.` };
    const op = ERP_OPERATIONS[wb.operation];
    return { sys, request: { method: wb.method ?? op.method, path: wb.path || op.path, body: r.body }, text: r.text };
  }

  /** Run an action type: validate, apply its effects, queue its ERP request, write the audit log. */
  apply(actionId: string, params: Record<string, unknown>, actor = this.actor): ActionResult {
    const def = this.definition.actionTypes.find((a) => a.id === actionId);
    const fail = (m: string, ids?: string[]) => ({ ok: false, message: m, audit: this.record(actor, actionId, params, ids ?? [], false, m) });
    if (!def) return fail(`Unknown action "${actionId}"`);
    for (const p of def.params) if (p.required && (params[p.id] === undefined || params[p.id] === '')) return fail(`${p.label} is required`);
    const targetId = String(params.target ?? '');
    const target = this.objects.get(targetId);
    if (!target || !this.is(target, def.objectType)) return fail(`${def.objectType} ${targetId} not found`, [targetId]);
    if (def.when && target.props[def.when.property] !== def.when.equals) return fail(`${def.label} is not possible now`, [targetId]);
    // Values another system owns are changed there, not by an action.
    const type = this.registry.objectType(target.type);
    for (const eff of def.effects)
      for (const k of Object.keys(eff.set)) {
        const owner = type?.properties.find((x) => x.id === k)?.systemOfRecord;
        if (owner === 'erp' || owner === 'sensor') return fail(`${k} is owned by ${owner === 'erp' ? 'the ERP' : 'the sensors'}; an action cannot change it.`, [targetId]);
      }
    let item: OutboxItem | undefined;
    if (def.writeBack) {
      const wb = def.writeBack;
      const req = this.writeBackRequest(def, params, actor, target);
      if ('error' in req) return fail(`Not sent: ${req.error}`, [targetId]);
      const id = `OBX-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const card = this.describe(targetId);
      item = {
        id,
        actionId,
        actionLabel: def.label,
        system: wb.system,
        target: targetId,
        requestedBy: actor,
        requestedAt: Date.now(),
        request: { ...req.request, idempotencyKey: id },
        summary: `${def.label}: ${card?.title ?? targetId}${typeof params.text === 'string' ? ` · "${params.text}"` : ''} → ${req.sys.label}`,
        state: wb.approval === 'none' ? 'queued' : 'awaiting-approval',
        approval: wb.approval,
        approverRoles: wb.approverRoles,
        operation: wb.operation,
        resultPath: wb.resultPath,
        attempts: 0,
        nextAttemptAt: Date.now(),
      };
    }
    const value = (e: ValueExpr): unknown =>
      'const' in e ? e.const : 'param' in e ? params[e.param] : 'now' in e ? Date.now() : actor;
    for (const eff of def.effects) {
      const props: Record<string, unknown> = {};
      for (const [k, e] of Object.entries(eff.set)) props[k] = value(e);
      this.objects.patch(targetId, props);
    }
    this.objects.flush();
    const entry = this.record(actor, actionId, params, [targetId], true, item ? `ERP request ${item.id}: ${OUTBOX_STATE_LABELS[item.state].toLowerCase()}` : undefined);
    if (item) this.outbox.add(item);
    return { ok: true, message: item ? (item.state === 'awaiting-approval' ? 'Waiting for approval before it is sent' : 'Queued to send') : undefined, audit: entry };
  }

  /** Runs a rule's next steps on an alert it opened, as "automation · <rule>". Approval rules still apply. */
  runSteps(rule: RuleDef, alertId: string) {
    const alert = this.objects.get(alertId);
    if (!alert) return;
    for (const step of rule.then ?? []) {
      const def = this.definition.actionTypes.find((a) => a.id === step.action);
      if (!def) {
        this.rules.stepDone(rule.id, false, `Unknown action "${step.action}"`);
        continue;
      }
      const params: Record<string, unknown> = { target: alertId };
      for (const [k, t] of Object.entries(step.params ?? {})) params[k] = fillMessage(t, alert);
      const r = this.apply(step.action, params, `automation · ${rule.label}`);
      this.rules.stepDone(rule.id, r.ok, r.message);
    }
  }

  /** Puts every pinned value and renamed area on the objects there are now (new objects get them as they arrive). */
  applyEdits() {
    const st = this.edits.snapshot;
    let changed = false;
    for (const [id, props] of Object.entries(st.objects)) {
      const o = this.objects.get(id);
      if (!o) continue;
      const patch: Record<string, unknown> = {};
      for (const [k, e] of Object.entries(props)) if (o.props[k] !== e.value) patch[k] = e.value;
      if (Object.keys(patch).length) {
        this.objects.patch(id, patch);
        changed = true;
      }
    }
    if (Object.keys(st.areas).length)
      for (const t of this.definition.objectTypes) {
        const zp = t.zoneProperty ?? 'zone';
        for (const o of this.objects.list(t.id)) {
          const z = o.props[zp];
          if (typeof z === 'string' && st.areas[z]) {
            this.objects.patch(o.id, { [zp]: st.areas[z].name });
            changed = true;
          }
        }
      }
    if (changed) this.objects.flush();
  }

  /** What the object editor shows for an object. */
  editInfo(id: string): EditInfo | null {
    const o = this.objects.get(id);
    const t = o && this.registry.objectType(o.type);
    if (!o || !t) return null;
    const pins = this.edits.of(id);
    const def = this.definition;
    const feedsOf = (prop: string) =>
      def.mappings
        .filter((m) => (m.objectType === t.id || t.interfaces?.includes(m.objectType)) && m.fields.some((f) => f.property === prop))
        .map((m) => def.sources.find((s) => s.id === m.source))
        .filter((s): s is NonNullable<typeof s> => !!s);
    const properties: EditableProperty[] = t.properties.map((p) => {
      const sources = feedsOf(p.id);
      const owner = p.systemOfRecord ?? 'sensor';
      let locked: string | undefined;
      if (p.derive) locked = 'Calculated from other values.';
      else if (owner === 'erp') {
        const erp = sources.find((s) => (s.system ?? (s.connector === 'erp' ? 'erp' : 'sensor')) === 'erp');
        if (erp) locked = `The ERP owns this and sends it (${erp.label}). Change it in the ERP; it arrives here on the next read.`;
      }
      return {
        id: p.id,
        label: p.label,
        type: p.type,
        unit: p.unit,
        enum: p.enum?.map((e) => ({ value: e.value, label: e.label })),
        value: p.derive ? this.read(id, p.id) : o.props[p.id],
        owner,
        feeds: sources.map((s) => s.label),
        pinned: pins[p.id],
        sourceValue: pins[p.id] ? this.edits.sourceValues.get(`${id}.${p.id}`) : undefined,
        locked,
      };
    });
    return { id, displayId: String(pins.displayId?.value ?? id), type: t.id, typeLabel: t.label, zoneProperty: t.zoneProperty, nameProperty: t.properties.some((p) => p.id === 'name') ? 'name' : undefined, properties };
  }

  /**
   * A person sets (or, with undefined, reverts) properties of an object. The
   * values are pinned over what sources send, and the change is audited.
   */
  editObject(id: string, changes: Record<string, unknown>, actor = this.actor): ActionResult {
    const info = this.editInfo(id);
    const fail = (m: string) => ({ ok: false, message: m, audit: this.record(actor, 'object.edit', changes, [id], false, m) });
    if (!info) return fail(`Object ${id} not found`);
    const set: Record<string, unknown> = {};
    const restore: Record<string, unknown> = {};
    for (const [k, raw] of Object.entries(changes)) {
      if (k === 'displayId') {
        const v = typeof raw === 'string' ? raw.trim() : undefined;
        if (v !== undefined && v !== id && this.objects.get(v)) return fail(`${v} is already the id of another object.`);
        set.displayId = !v || v === id ? undefined : v;
        if (set.displayId === undefined) restore.displayId = undefined;
        continue;
      }
      const p = info.properties.find((x) => x.id === k);
      if (!p) return fail(`${info.typeLabel} has no property "${k}".`);
      if (p.locked) return fail(`${p.label}: ${p.locked}`);
      if (raw === undefined) {
        set[k] = undefined;
        // Back to what the source said last, if it said anything while pinned.
        const sv = this.edits.sourceValues.get(`${id}.${k}`);
        if (sv !== undefined) restore[k] = sv;
        continue;
      }
      const v = p.type === 'vec3' && Array.isArray(raw) ? raw.map((x) => (x === '' || x === null ? NaN : Number(x))) : coerce(raw, p.type as never);
      if ((p.type === 'number' || p.type === 'integer') && typeof v !== 'number') return fail(`${p.label} must be a number.`);
      if (p.type === 'vec3' && !(Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x)))) return fail(`${p.label} needs three numbers (east, up, south).`);
      if (p.enum && !p.enum.some((e) => e.value === v)) return fail(`${p.label} must be one of ${p.enum.map((e) => e.label).join(', ')}.`);
      set[k] = v;
    }
    // Keep the value from before the first pin, so reverting restores it even when the source sends it only once.
    const pinned = this.edits.of(id);
    const current = this.objects.get(id)?.props ?? {};
    for (const [k, v] of Object.entries(set)) {
      const key = `${id}.${k}`;
      if (v !== undefined && !pinned[k] && k in current) this.edits.sourceValues.set(key, current[k]);
    }
    this.edits.set(id, set, actor);
    const patch = { ...restore, ...Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)) };
    if (Object.keys(patch).length) {
      this.objects.patch(id, patch);
      this.objects.flush();
    }
    const what = Object.entries(changes)
      .map(([k, v]) => (v === undefined ? `${k} back to its source` : `${k} = ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`))
      .join('; ');
    return { ok: true, audit: this.record(actor, 'object.edit', changes, [id], true, what) };
  }

  /** Renames an area for every object in it, and in labels that mention it. */
  renameArea(from: string, to: string, actor = this.actor): ActionResult {
    const name = to.trim();
    if (!from) return { ok: false, message: 'No area to rename', audit: this.record(actor, 'area.rename', { from, to }, [], false, 'No area') };
    // Objects already carry the current name: point them at the new one before the rename is stored.
    for (const t of this.definition.objectTypes) {
      const zp = t.zoneProperty ?? 'zone';
      for (const o of this.objects.list(t.id)) if (o.props[zp] === from) this.objects.patch(o.id, { [zp]: name || from });
    }
    this.edits.renameArea(from, name, actor);
    this.objects.flush();
    return { ok: true, audit: this.record(actor, 'area.rename', { from, to: name }, [], true, `Area "${from}" is now "${name}"`) };
  }

  /** A person decides a held value: take it (overwriting the owner's) or keep the owner's. */
  resolveReview(id: string, take: boolean, actor = this.actor) {
    const c = this.mapping.reviews.get(id);
    if (!c) return false;
    this.mapping.reviews.delete(id);
    if (take && this.objects.get(c.objectId)) {
      this.objects.patch(c.objectId, { [c.property]: c.value });
      this.objects.flush();
    }
    this.record(actor, take ? 'review.take' : 'review.keep-owner', { property: c.property, value: c.value, ownerValue: c.ownerValue, source: c.source }, [c.objectId], true, take ? `Took ${c.source}'s value over the ${c.owner}'s` : `Kept the ${c.owner}'s value`);
    return true;
  }

  /** Puts each request's progress and the ERP's number on the object it is about. */
  private syncOutbox(items: OutboxItem[]) {
    let changed = false;
    for (const it of items) {
      const wb = this.definition.actionTypes.find((a) => a.id === it.actionId)?.writeBack;
      const o = this.objects.get(it.target);
      if (!wb || !o) continue;
      const props: Record<string, unknown> = {};
      const label = OUTBOX_STATE_LABELS[it.state];
      if (wb.statusProperty && o.props[wb.statusProperty] !== label && this.latestFor(items, it)) props[wb.statusProperty] = label;
      if (wb.resultProperty && it.erpId && o.props[wb.resultProperty] !== it.erpId && this.latestFor(items, it)) props[wb.resultProperty] = it.erpId;
      if (Object.keys(props).length) {
        this.objects.patch(it.target, props);
        changed = true;
      }
    }
    if (changed) this.objects.flush();
  }

  /** Only the newest request of an action on an object shows on it. */
  private latestFor(items: OutboxItem[], it: OutboxItem) {
    return !items.some((x) => x.target === it.target && x.actionId === it.actionId && x.requestedAt > it.requestedAt);
  }

  onAction(fn: (a: AuditEntry) => void) {
    this.actionListeners.add(fn);
    return () => void this.actionListeners.delete(fn);
  }

  /** Every record as it arrives, before mapping (lineage and previews). */
  onRecord(fn: (e: Envelope) => void) {
    this.recordListeners.add(fn);
    return () => void this.recordListeners.delete(fn);
  }
}
