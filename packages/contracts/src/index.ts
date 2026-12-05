/**
 * Platform contracts (v0, unstable until the Pipelines phase).
 *
 * Every app (Console, Studio, Field), connector plugin and outside system
 * talks to the platform in these shapes only. Definitions are plain JSON, so
 * they can be stored, versioned, diffed, exported and generated as JSON Schema
 * without code. Nothing here depends on a vendor or a library.
 */

export const CONTRACTS_VERSION = '0.1.0';

export type Level = 'ok' | 'warn' | 'alarm';

// ───────────────────────── ontology ─────────────────────────

export type PropertyType = 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'timestamp' | 'vec3' | 'geopoint' | 'json';

/** Who owns a value. Prevents two systems overwriting each other. */
export type SystemOfRecord = 'sensor' | 'platform' | 'erp' | 'person' | 'derived' | 'static';

export interface EnumValue {
  value: string;
  label: string;
  level?: Level;
}

export interface PropertyDef {
  id: string;
  label: string;
  type: PropertyType;
  unit?: string;
  description?: string;
  /** Decimal places when shown. */
  decimals?: number;
  enum?: EnumValue[];
  range?: { min?: number; max?: number };
  /** Status from the value: above warn / alarm (or below, for e.g. fuel). */
  thresholds?: { warn: number; alarm: number; direction?: 'above' | 'below' };
  /** Status from a function (e.g. speed against a zone limit). Function id in the package. */
  levelFn?: string;
  /** Shown as a bar: value / max, where max is a number or another property id. */
  bar?: { max: number | string };
  /** Display multiplier, e.g. 100 to show a 0–1 fraction as %. */
  displayScale?: number;
  /** Computed from other properties by a package function. */
  derive?: string;
  systemOfRecord?: SystemOfRecord;
  /** Position in the object card; omitted = not shown there (still readable). */
  cardOrder?: number;
}

export interface InterfaceDef {
  id: string;
  label: string;
  description?: string;
  /** Property ids every implementing type must have. */
  properties: string[];
}

export type Render3d =
  | { kind: 'builtin'; ref: string }
  | { kind: 'model'; assetId: string }
  | { kind: 'marker' }
  | { kind: 'none' };

export interface ObjectTypeDef {
  id: string;
  label: string;
  plural: string;
  description?: string;
  icon?: string;
  interfaces?: string[];
  /** Card title, e.g. "Haul Truck {id}" or "{name}". */
  titleTemplate: string;
  /** Property holding the model / kind line, the area, the status and the health. */
  kindProperty?: string;
  zoneProperty?: string;
  statusProperty?: string;
  healthProperty?: string;
  properties: PropertyDef[];
  render3d?: Render3d;
}

export interface LinkTypeDef {
  id: string;
  label: string;
  from: string;
  to: string;
  cardinality: 'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many';
  /** How links are found: a property holding the other object's id, or a function. */
  resolve: { by: 'property'; property: string } | { by: 'function'; fn: string };
}

export interface ParamDef {
  id: string;
  label: string;
  type: PropertyType | 'object';
  objectType?: string;
  required?: boolean;
}

export type ValueExpr = { const: unknown } | { param: string } | { now: true } | { actor: true };

export interface ActionTypeDef {
  id: string;
  label: string;
  description?: string;
  /** Object type the action changes; its id comes from the param named `target`. */
  objectType: string;
  params: ParamDef[];
  /** Only allowed when the target's property matches (e.g. status = open). */
  when?: { property: string; equals: unknown };
  effects: { set: Record<string, ValueExpr> }[];
  roles?: string[];
}

export interface RuleDef {
  id: string;
  label: string;
  objectType: string;
  /** Expression over the object's properties, e.g. "speedKmh > speedLimitKmh * 1.15". */
  when: string;
  forSeconds?: number;
  severity: 'critical' | 'warning' | 'info';
  autoClear: boolean;
  message: string;
  enabled: boolean;
}

export interface KpiDef {
  id: string;
  label: string;
  objectId: string;
  property: string;
  unit?: string;
  decimals?: number;
  /** Plan value: a number or a property id on the same object. */
  plan?: number | string;
  thresholds?: PropertyDef['thresholds'];
}

// ───────────────────────── sources ─────────────────────────

export interface FieldDef {
  path: string;
  type: PropertyType;
  unit?: string;
  description?: string;
}

export interface StreamDef {
  id: string;
  label: string;
  description?: string;
  /** Expected messages per second for one subject (for health). */
  rateHz?: number;
  fields: FieldDef[];
}

export interface SourceDef {
  id: string;
  label: string;
  /** Connector plugin id, e.g. "simulator", "mqtt", "rest". */
  connector: string;
  /** Settings validated by the connector's settings schema. Secrets are referenced, never inlined. */
  settings: Record<string, unknown>;
  streams: StreamDef[];
  owner?: string;
  location?: string;
  /** Where it runs. */
  runsOn?: 'cloud' | 'agent' | 'browser';
  enabled: boolean;
}

export type Transform =
  | { kind: 'scale'; factor: number; offset?: number }
  | { kind: 'round'; decimals: number }
  | { kind: 'lookup'; table: Record<string, unknown>; fallback?: unknown };

export interface FieldMapping {
  property: string;
  /** Dot path into the record's data. */
  path?: string;
  const?: unknown;
  transform?: Transform[];
  /** 'if-empty': only write when the object has no value yet (another system or a person set it first). */
  write?: 'always' | 'if-empty';
}

/**
 * A quality check on a record field (after computed fields). On failure the
 * record is kept and counted ('flag'), the field is not written ('skip-field'),
 * or the whole record is dropped ('drop').
 */
export interface QualityCheck {
  id: string;
  label?: string;
  path: string;
  kind: 'required' | 'range' | 'allowed' | 'pattern' | 'expr';
  min?: number;
  max?: number;
  values?: string[];
  pattern?: string;
  /** For kind 'expr': must be true, e.g. "value >= 0 && value <= capacity". */
  expr?: string;
  onFail: 'flag' | 'skip-field' | 'drop';
}

/** A field computed from the record (and other objects) before mapping, e.g. "payload / capacity * 100". */
export interface ComputedField {
  path: string;
  expr: string;
  description?: string;
}

/** Counters for one mapping (pipeline) in a running runtime. */
export interface PipelineStats {
  in: number;
  written: number;
  filtered: number;
  dropped: number;
  noId: number;
  conflicts: number;
  errors: number;
  lastAt: number | null;
  lastError?: string;
  /** Per check: failures and the latest failing example. */
  checks: Record<string, { failed: number; example?: { id?: string; value: unknown; at: number } }>;
}

export interface MappingDef {
  id: string;
  source: string;
  stream: string;
  objectType: string;
  /** Pipeline steps, in order: keep records where `filter` is true, add computed fields, run checks, then map fields. */
  filter?: string;
  computed?: ComputedField[];
  checks?: QualityCheck[];
  /** Optional name shown in the Pipelines tab. */
  label?: string;
  /** Object id: the record's subject, or a field in its data. */
  key: { from: 'subject' } | { from: 'field'; path: string };
  /** upsert creates or updates; patch only updates existing objects. */
  mode: 'upsert' | 'patch';
  fields: FieldMapping[];
}

// ───────────────────────── integrations (outbound) ─────────────────────────

/**
 * Scopes an API client can hold: read:* or read:<object type>, act:* or
 * act:<action id>, events (subscribe), lineage.
 */
export type ApiScope = string;

/** A system allowed to call the API (BI tool, ERP middleware, mobile app). The key itself is never stored, only its hash. */
export interface ApiClientDef {
  id: string;
  label: string;
  owner?: string;
  scopes: ApiScope[];
  /** First characters of the key, to recognise it ("tw_live_3fa9…"). */
  keyPrefix: string;
  /** SHA-256 of the key, hex. */
  keyHash: string;
  createdAt: number;
  enabled: boolean;
}

export type EventType = 'object.created' | 'object.changed' | 'level.changed' | 'alert.opened' | 'alert.closed' | 'action.executed';

/** A platform event, CloudEvents-style. Webhook bodies are this shape. */
export interface PlatformEvent {
  specversion: '1.0';
  id: string;
  /** e.g. "level.changed". */
  type: EventType;
  /** "/workspaces/<ws>/objects/<type>/<id>" */
  source: string;
  subject?: string;
  time: string;
  objectType?: string;
  data: Record<string, unknown>;
}

export interface WebhookDef {
  id: string;
  label: string;
  url: string;
  events: EventType[];
  /** Only these object types (empty: all). */
  objectTypes?: string[];
  /** Only events where this is true, e.g. severity == "critical". Fields of the event data and the object. */
  condition?: string;
  /** Signs each body: X-Signature: sha256=<hex HMAC of the body>. */
  secret?: SecretRef;
  /** At most one event per object every N seconds (object.changed). */
  throttleSeconds?: number;
  enabled: boolean;
}

export interface IntegrationsDef {
  apiClients: ApiClientDef[];
  webhooks: WebhookDef[];
}

export interface WebhookDelivery {
  webhookId: string;
  eventId: string;
  eventType: EventType;
  subject?: string;
  at: number;
  attempt: number;
  ok: boolean;
  status?: number;
  /** When the receiver's answer cannot be read (browser cross-origin). */
  opaque?: boolean;
  error?: string;
  ms?: number;
}

// ───────────────────────── packages ─────────────────────────

/** Everything that describes one kind of operation; reusable across sites. */
export interface PackageDef {
  id: string;
  name: string;
  version: string;
  description?: string;
  interfaces: InterfaceDef[];
  objectTypes: ObjectTypeDef[];
  linkTypes: LinkTypeDef[];
  actionTypes: ActionTypeDef[];
  rules: RuleDef[];
  kpis: KpiDef[];
  sources: SourceDef[];
  mappings: MappingDef[];
  /** API clients and webhooks of the workspace (optional: packages ship none). */
  integrations?: IntegrationsDef;
}

/** A published, immutable version of a workspace's definitions. */
export interface PublishedVersion {
  version: number;
  publishedAt: number;
  publishedBy: string;
  note: string;
  definition: PackageDef;
}

// ───────────────────────── runtime records ─────────────────────────

/** One record from a source (CloudEvents-style envelope). */
export interface Envelope<T = Record<string, unknown>> {
  /** Source id. */
  source: string;
  /** Stream id within the source. */
  type: string;
  /** Entity the record is about, if any (truck id, sensor tag…). */
  subject?: string;
  /** Device / event time, ms since epoch. */
  time: number;
  data: T;
}

export interface ObjectRecord {
  id: string;
  type: string;
  props: Record<string, unknown>;
  updatedAt: number;
  version: number;
}

export interface SourceStatus {
  sourceId: string;
  state: 'ok' | 'degraded' | 'down' | 'off';
  /** Records per second over the last window. */
  rate: number;
  lastSeen: number | null;
  errors: number;
  lastError?: string;
  /** Latest record per stream, for previews. */
  samples: Record<string, Envelope>;
}

export interface AuditEntry {
  id: string;
  ts: number;
  actor: string;
  action: string;
  params: Record<string, unknown>;
  objectIds: string[];
  ok: boolean;
  message?: string;
}

// ───────────────────────── plugins ─────────────────────────

export type ConnectorCapability = 'test' | 'discover' | 'preview' | 'read' | 'stream' | 'write' | 'command';

/**
 * A secret in a source's settings is never stored inline: the settings hold a
 * reference and the runtime resolves it from its secret store (a vault on a
 * server, the browser's own storage in the demo).
 */
export interface SecretRef {
  secret: string;
}
export const isSecretRef = (v: unknown): v is SecretRef => !!v && typeof v === 'object' && typeof (v as SecretRef).secret === 'string';

export interface ConnectionTest {
  ok: boolean;
  message: string;
  latencyMs?: number;
}

/** What a connector found when it looked at a source: streams with inferred fields, and sample records. */
export interface Discovery {
  streams: StreamDef[];
  samples: Envelope[];
}

export interface ConnectorManifest {
  id: string;
  label: string;
  version: string;
  /** Icon name from the shared icon set. */
  icon?: string;
  /** Vendor-neutral protocol or product family, e.g. "HTTP / JSON", "MQTT 3.1.1 / 5". */
  protocol?: string;
  category: 'sensors' | 'database' | 'api' | 'files' | 'cameras' | 'video-analytics' | 'erp' | 'forms' | 'external' | 'demo';
  description: string;
  /** JSON Schema of the settings; the setup form is generated from it. */
  settingsSchema: Record<string, unknown>;
  capabilities: ConnectorCapability[];
  runsOn: ('cloud' | 'agent' | 'browser')[];
}
