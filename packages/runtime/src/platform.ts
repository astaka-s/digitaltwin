import type { AuditEntry, Envelope, ObjectRecord, PackageDef, SourceStatus, ValueExpr } from '@platform/contracts';
import { ObjectStore } from './objectStore';
import { MappingEngine } from './mapping';
import { ConnectorHost, noEnv, type Connector, type ConnectorEnv } from './connectors';
import { Registry, type RegistryStorage } from './registry';
import { lineageOf, type Lineage } from './lineage';
import { VideoAnalytics } from './video';
import { GeofenceMonitor } from './geofences';
import { AgentHub } from './agents';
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
    this.mapping.load(cur.definition.mappings, cur.definition.objectTypes);
    this.video.load(cur.definition);
    this.geofences.load(cur.definition);
    this.objects.holdFlush = true;
    this.sources.sync(cur.definition.sources);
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

  /** Run an action type: validate, apply its effects, write the audit log. */
  apply(actionId: string, params: Record<string, unknown>, actor = this.actor): ActionResult {
    const def = this.definition.actionTypes.find((a) => a.id === actionId);
    const audit = (ok: boolean, message?: string, ids: string[] = []): AuditEntry => {
      const entry: AuditEntry = { id: `ACT-${Date.now().toString(36)}-${++auditSeq}`, ts: Date.now(), actor, action: actionId, params, objectIds: ids, ok, message };
      this.audit.push(entry);
      if (this.audit.length > 500) this.audit.shift();
      for (const l of this.actionListeners) l(entry);
      return entry;
    };
    const fail = (m: string, ids?: string[]) => ({ ok: false, message: m, audit: audit(false, m, ids) });
    if (!def) return fail(`Unknown action "${actionId}"`);
    for (const p of def.params) if (p.required && params[p.id] === undefined) return fail(`${p.label} is required`);
    const targetId = String(params.target ?? '');
    const target = this.objects.get(targetId);
    if (!target || target.type !== def.objectType) return fail(`${def.objectType} ${targetId} not found`, [targetId]);
    if (def.when && target.props[def.when.property] !== def.when.equals) return fail(`${def.label} is not possible now`, [targetId]);
    const value = (e: ValueExpr): unknown =>
      'const' in e ? e.const : 'param' in e ? params[e.param] : 'now' in e ? Date.now() : actor;
    for (const eff of def.effects) {
      const props: Record<string, unknown> = {};
      for (const [k, e] of Object.entries(eff.set)) props[k] = value(e);
      this.objects.patch(targetId, props);
    }
    this.objects.flush();
    return { ok: true, audit: audit(true, undefined, [targetId]) };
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
