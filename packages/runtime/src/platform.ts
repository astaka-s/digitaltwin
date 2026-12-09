import type { ActionTypeDef, AuditEntry, Envelope, ObjectRecord, OutboxItem, PackageDef, SourceStatus, ValueExpr } from '@platform/contracts';
import { ObjectStore } from './objectStore';
import { MappingEngine } from './mapping';
import { ConnectorHost, noEnv, type Connector, type ConnectorEnv } from './connectors';
import { Registry, type RegistryStorage } from './registry';
import { lineageOf, type Lineage } from './lineage';
import { VideoAnalytics } from './video';
import { GeofenceMonitor } from './geofences';
import { AgentHub } from './agents';
import { MemoryOutboxStorage, Outbox, OUTBOX_STATE_LABELS, resolveErpSources, type OutboxStorage } from './outbox';
import { ERP_OPERATIONS, renderTemplate, resultOf } from './erpOps';
import { describeObject, type FunctionContext, type ObjectCard, type PackageFunction } from './describe';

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
    this.sources = new ConnectorHost((e) => {
      this.mapping.apply(e);
      this.video.handle(e);
      for (const l of this.recordListeners) l(e);
    }, o.env ?? noEnv);
    for (const c of o.connectors) this.sources.register(c);
    this.sources.remoteRunner = true;
    const env = o.env ?? noEnv;
    this.agents = new AgentHub(this.sources, o.workspace ?? 'default', (n) => env.secret(n));
    this.outbox = new Outbox(o.outbox ?? new MemoryOutboxStorage(), {
      system: (id) => this.definition.integrations?.erpSystems?.find((x) => x.id === id),
      resultOf: (it, body) => resultOf(it.operation, body, it.resultPath),
      audit: (action, it, actor, ok, message) => this.record(actor, action, { item: it.id, actionId: it.actionId, system: it.system }, [it.target], ok, message),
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
    // Definitions published elsewhere (the Studio) take effect without a reload.
    this.registry.subscribe(() => this.applyDefinitions());
  }

  private applied = 0;
  private applyDefinitions() {
    const cur = this.registry.current;
    if (cur.version === this.applied) return;
    this.applied = cur.version;
    this.mapping.load(cur.definition.mappings, cur.definition.objectTypes, cur.definition.interfaces, cur.definition.sources);
    this.video.load(cur.definition);
    this.geofences.load(cur.definition);
    this.objects.holdFlush = true;
    this.sources.sync(resolveErpSources(cur.definition));
    this.agents.load(cur.definition);
    this.objects.holdFlush = false;
    this.objects.flush();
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
  }

  get(id: string): ObjectRecord | undefined {
    return this.objects.get(id);
  }

  list(type: string) {
    return this.objects.list(type);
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
