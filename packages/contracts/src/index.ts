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

/**
 * What a property is about: a fixed detail of the object (name, serial,
 * capacity), a live reading (temperature, position, status) or a value
 * calculated from others (health, forecasts).
 */
export type PropertyKind = 'attribute' | 'telemetry' | 'calculated';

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
  /** Calculated: the properties of the same object it is worked out from (for lineage). */
  inputs?: string[];
  systemOfRecord?: SystemOfRecord;
  /** Attribute, telemetry or calculated. Absent: follows `derive` and `systemOfRecord` (see propertyKind). */
  kind?: PropertyKind;
  /** An attribute that may stay empty (others count against the object's completeness). */
  optional?: boolean;
  /** Telemetry: how often a reading is expected, seconds. It is live within 3× this (default 2 min). */
  expectEverySec?: number;
  /** An attribute that names the object in feeds (IMEI, serial, IP, MAC, DevEUI): feeds keyed by identity find the object by it. */
  identifier?: boolean;
  /**
   * When a source that is not the owner writes this property while the owner
   * also feeds it: keep the owner's value (default), take the latest write,
   * or hold the other value for a person to review.
   */
  onConflict?: 'keep-owner' | 'last-write' | 'review';
  /** Position in the object card; omitted = not shown there (still readable). */
  cardOrder?: number;
}

export interface InterfaceDef {
  id: string;
  label: string;
  description?: string;
  /** Property ids every implementing type must have. */
  properties: string[];
  /**
   * Earlier property lists of a package interface. A saved definition still on
   * one of them (never edited) is upgraded: it gets this list, and the package
   * types that implement the interface now.
   */
  formerly?: string[][];
}

/** Real dimensions of a machine (OEM spec sheet), metres. */
export interface SpecDims {
  length: number;
  width: number;
  height: number;
}

export type Render3d =
  | { kind: 'builtin'; ref: string; spec?: SpecDims }
  /** A model from the Site & 3D library, shared by every object of the type (moving vehicles). */
  | { kind: 'model'; assetId: string; builtin?: string; spec?: SpecDims; scale?: number }
  /** A simple 3D shape standing for each object: a pin, a cabinet, a mast… in a colour. */
  | { kind: 'marker'; shape?: MarkerShape; color?: string; size?: number }
  | { kind: 'none' };

export type MarkerShape = 'pin' | 'cabinet' | 'mast' | 'pole' | 'tank' | 'pump' | 'box';

/**
 * How a type's objects show on Vision's 3D site (beyond the built-in machines):
 * where each one is, the value on its tag, and the layer it belongs to.
 * Drawn with the type's render3d (a marker shape or a library model).
 */
export interface DisplayDef {
  /** Fixed: each object has a pin on the site (site.pins). Property: a position property ([x, y, z] site metres) that moves with the data. */
  position: { from: 'fixed' } | { from: 'property'; property: string };
  /** A value shown on the object's tag in 3D, e.g. level. */
  tagProperty?: string;
  /** Layer name: Vision's View menu shows or hides each layer. */
  layer?: string;
}

/** What kind of thing a twin type is. */
export type ObjectFamily = 'asset' | 'device' | 'software' | 'person' | 'place' | 'work';

export interface ObjectTypeDef {
  id: string;
  label: string;
  plural: string;
  /** Asset, device, software, person, place or work (absent: asset). */
  family?: ObjectFamily;
  description?: string;
  icon?: string;
  interfaces?: string[];
  /** Card title, e.g. "Pump {id}" or "{name}". */
  titleTemplate: string;
  /** Property holding the model / kind line, the area, the status and the health. */
  kindProperty?: string;
  zoneProperty?: string;
  statusProperty?: string;
  healthProperty?: string;
  properties: PropertyDef[];
  render3d?: Render3d;
  /** Top folder in the data browser, e.g. "Vehicles", "Plant", "Devices". */
  category?: string;
  /** How its objects show on the 3D site (types added through the Studio). */
  display?: DisplayDef;
}

/**
 * A folder inside an object in the data browser, usually named after the device
 * that measures the values (GPS Tracker, OBD, Driver Camera). Values stay on the
 * object they describe (a vehicle's coolant is the vehicle's); the package only says
 * where they are filed. When `device` is set, the folder is that device's object
 * (its IMEI, firmware, last seen) for the object it is installed in.
 */
export interface DataPackageDef {
  id: string;
  /** Folder name, e.g. "GPS Tracker". */
  label: string;
  description?: string;
  /** Object types or interfaces it applies to. */
  appliesTo: string[];
  /** The device object behind the folder: its type and the property holding the object it is installed in. */
  device?: { type: string; installedIn: string };
  /**
   * When the folder shows for an object: this property has a value (e.g. trackerId).
   * Without it: when any of its values has one. A shown package takes its values
   * from packages listed before it (kits are listed after the built-in ones).
   */
  presentWhen?: string;
  /** Built-in packages this one takes over when it shows (their other values move into it), e.g. a GPS tracker replaces "gps". */
  replaces?: string[];
  /** Plain folders inside it ('' = directly in the package), each with its values in order. */
  folders: { folder: string; properties: string[] }[];
}

/**
 * How two objects relate. installed-in: a part inside a host (its position
 * follows the host). depends-on: needs the other to work, by data or power
 * (root cause and impact follow these). runs-on: software on a device.
 * operated-by, assigned-to, in-place, about: people, work, places, context.
 */
export type RelationKind = 'installed-in' | 'depends-on' | 'runs-on' | 'operated-by' | 'assigned-to' | 'in-place' | 'about';

/** A relation of a registered object to another object, kept with its dates. */
export interface ObjectLink {
  kind: RelationKind;
  /** The other object's id. */
  to: string;
  /** depends-on: by data (wifi, cellular, ethernet) or power (DC, AC). */
  medium?: 'data' | 'power';
  /** How, in words: "wifi", "cellular", "USB", "12 V DC", "230 V AC". */
  via?: string;
  /** From and until when (ISO dates); without until it holds now. */
  since?: string;
  until?: string;
  /** installed-in: where on the host, metres from its origin (y up). */
  mount?: { x?: number; y?: number; z?: number };
}

/** A template of parts and their relations (a CCTV pole kit, a mobile equipment kit), for the types or interfaces it applies to. */
export interface KitDef {
  id: string;
  label: string;
  description?: string;
  appliesTo: string[];
  parts: KitPart[];
}

export interface KitPart {
  /** Its place in the kit, e.g. "router", "battery". */
  slot: string;
  label: string;
  /** Twin type of the part. */
  type: string;
  required?: boolean;
  mount?: { x?: number; y?: number; z?: number };
  /** Relations of this part: to another slot, or to 'host'. Every part is installed in the host unless it says otherwise. */
  links?: { kind: RelationKind; to: string; medium?: 'data' | 'power'; via?: string }[];
}

export interface LinkTypeDef {
  id: string;
  label: string;
  /** What the relation means (absent: an association). */
  kind?: RelationKind;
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
  /** Object type (or interface) the action changes; its id comes from the param named `target`. */
  objectType: string;
  params: ParamDef[];
  /** Only allowed when the target's property matches (e.g. status = open). */
  when?: { property: string; equals: unknown };
  effects: { set: Record<string, ValueExpr> }[];
  roles?: string[];
  /** Also send a request to an ERP or maintenance system (through the outbox). */
  writeBack?: WriteBackDef;
}

/**
 * What an action sends to an ERP or maintenance system. The body is a JSON
 * template: {param.x}, {target.prop}, {target.id}, {actor}, {now} and
 * {link.prop} (the object the target is about, e.g. an alert's equipment).
 */
export interface WriteBackDef {
  system: string;
  /** Kind of request; decides the path, how the reply is read and the default body. */
  operation: ErpOperation;
  /** Overrides the operation's path, e.g. /sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification. */
  path?: string;
  method?: 'POST' | 'PATCH' | 'PUT';
  body: string;
  /** none: sent at once; one: someone with an approver role; two-person: an approver other than the requester. */
  approval: 'none' | 'one' | 'two-person';
  approverRoles?: string[];
  /** Where the ERP's reference (notification / work order number) is written on the target object. */
  resultProperty?: string;
  /** Reply field holding the reference, for the generic REST operation (dot path). */
  resultPath?: string;
  /** Where the request's progress (awaiting approval, sent, failed…) is written on the target object. */
  statusProperty?: string;
}

export type ErpOperation = 'sap-notification' | 'sap-order' | 'sap-confirmation' | 'maximo-sr' | 'rest';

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
  /** What happens next when this rule opens an alert: actions run on the alert, e.g. a maintenance request to the ERP. */
  then?: RuleStepDef[];
}

/**
 * An action run on each alert a rule opens. Param values are templates
 * filled from the alert: {title}, {detail}, {severity}, {entityId}, {zone}.
 * The action's ERP approval rules still apply.
 */
export interface RuleStepDef {
  action: string;
  params?: Record<string, string>;
}

/** Keeps the history of twins' number values, for trends and the API. */
export interface HistorianDef {
  enabled: boolean;
  /** Twin types whose number values are kept. */
  objectTypes: string[];
  /** At most one value per property this often. */
  everySeconds: number;
  /** How long values are kept. */
  keepHours: number;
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
  /**
   * How it shows on a KPI card (all optional). Text may hold {expressions}
   * over the object's values, e.g. "{coalPlanPct}% of day plan".
   */
  /** Shown instead of the property: an expression over the object's values. */
  valueExpr?: string;
  /** A second line under the value. */
  sub?: string;
  /** What it means, on hover. */
  about?: string;
  /** A gauge against the plan (plan ±25 %); amber 4 % and red 10 % above it. */
  planGauge?: boolean;
  /** Amber or red when this expression over the object's values is true (instead of thresholds). */
  warnWhen?: string;
  alarmWhen?: string;
  /** Roles that see it on their screen by default (everyone when absent). */
  roles?: string[];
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
  /** For runsOn 'agent': which on-site agent runs it. */
  agentId?: string;
  /** What this source is the system of record for (default from the connector: ERP connectors 'erp', forms 'person', the rest 'sensor'). */
  system?: SystemOfRecord;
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
  /** Values not written because another system owns the property. */
  ownerHeld?: number;
  lastAt: number | null;
  lastError?: string;
  /** Per check: failures and the latest failing example. */
  checks: Record<string, { failed: number; example?: { id?: string; value: unknown; at: number } }>;
}

export interface MappingDef {
  id: string;
  source: string;
  stream: string;
  /** An object type, or an interface (then only patch: updates existing objects of any type that has it). */
  objectType: string;
  /** Pipeline steps, in order: keep records where `filter` is true, add computed fields, run checks, then map fields. */
  filter?: string;
  computed?: ComputedField[];
  checks?: QualityCheck[];
  /** Optional name shown in the Pipelines tab. */
  label?: string;
  /**
   * Object id: the record's subject, a field in its data, always one object
   * (a source that describes a single thing), or by identity: an identifier
   * (IMEI, serial, IP…) of a registered object, from a field or the subject.
   */
  key: { from: 'subject' } | { from: 'field'; path: string } | { from: 'fixed'; id: string } | { from: 'identity'; path?: string };
  /** host: the record is about the object the identified device is installed in (position, speed…); the device is noted as having measured it. */
  onto?: 'self' | 'host';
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

export type EventType = 'object.created' | 'object.changed' | 'level.changed' | 'alert.opened' | 'alert.closed' | 'action.executed' | 'detection.created';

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
  /** Alert events only from these rules (empty: alerts from anything). */
  rules?: string[];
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
  /** ERP and maintenance systems the twin reads from and writes back to. */
  erpSystems?: ErpSystemDef[];
}

/** SAP S/4HANA (OData), IBM Maximo (OSLC REST), any REST API or the client's middleware, or the demo sandbox. */
export type ErpKind = 'sap-s4' | 'maximo' | 'rest' | 'sandbox';

export interface ErpSystemDef {
  id: string;
  label: string;
  kind: ErpKind;
  /** e.g. https://s4.example.com, https://maximo.example.com/maximo, or sandbox://sap for the demo sandbox. */
  baseUrl: string;
  /** SAP client (sap-client), e.g. 100. */
  sapClient?: string;
  auth: {
    kind: 'none' | 'basic' | 'bearer' | 'api-key' | 'oauth2';
    username?: string;
    password?: SecretRef;
    token?: SecretRef;
    apiKeyHeader?: string;
    apiKey?: SecretRef;
    tokenUrl?: string;
    clientId?: string;
    clientSecret?: SecretRef;
    scope?: string;
  };
  /** Calls go from the platform, or from an on-site agent when the ERP is inside the site network. */
  via: 'platform' | 'agent';
  agentId?: string;
  /** Link to an object in the ERP's own screens: {erpId} and {id} are filled in. */
  openUrl?: string;
  enabled: boolean;
}

/** A request to an ERP: what an outbox item sends and an agent relays. */
export interface ErpRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT';
  /** Path below the system's base URL, with its query. */
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** Sent as Idempotency-Key where the system supports it; always kept with the item. */
  idempotencyKey?: string;
}

export interface ErpResponse {
  status: number;
  ok: boolean;
  body: unknown;
  ms: number;
  error?: string;
}

/** One write-back on its way to an ERP: kept, approved, sent and answered in order. */
export interface OutboxItem {
  /** Also the idempotency key. */
  id: string;
  actionId: string;
  actionLabel: string;
  system: string;
  target: string;
  requestedBy: string;
  requestedAt: number;
  request: ErpRequest;
  /** For people: what is being sent, in one line. */
  summary: string;
  state: 'awaiting-approval' | 'queued' | 'sending' | 'sent' | 'failed' | 'unknown' | 'rejected';
  approval: WriteBackDef['approval'];
  approverRoles?: string[];
  operation: ErpOperation;
  /** Reply field holding the ERP's number (else the operation's usual one). */
  resultPath?: string;
  approvedBy?: string;
  approvedAt?: number;
  rejectedBy?: string;
  note?: string;
  attempts: number;
  nextAttemptAt?: number;
  lastError?: string;
  response?: ErpResponse;
  /** The ERP's reference for what was created (notification / work order number). */
  erpId?: string;
  sentAt?: number;
}

/** A value held back because another system owns the property. */
export interface OwnerConflict {
  id: string;
  objectId: string;
  property: string;
  owner: SystemOfRecord;
  ownerValue: unknown;
  /** The source that tried to write, and its value. */
  source: string;
  system: SystemOfRecord;
  value: unknown;
  at: number;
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
// ───────────────────────── cameras and video analytics ─────────────────────────

/** How a camera's picture reaches a browser. RTSP needs an on-site agent to relay it. */
export type StreamKind = 'scene' | 'hls' | 'webrtc' | 'mjpeg' | 'snapshot' | 'rtsp';

export interface CameraStreamDef {
  /** RTSP cameras: the on-site agent that pulls the stream and relays it as HLS. */
  agentId?: string;
  kind: StreamKind;
  /** Main stream (HLS playlist, WHEP endpoint, MJPEG or JPEG URL, rtsp://…). */
  url?: string;
  /** Lower-resolution stream for tiles and the camera wall. */
  subUrl?: string;
  username?: string;
  password?: SecretRef;
  /** Snapshot cameras: seconds between pictures. */
  refreshSeconds?: number;
  /** RTSP via an agent: re-encode to H.264 (for H.265 cameras; costs agent CPU). */
  transcode?: boolean;
}

/** An area of the picture where detections are ignored (sky, a reflective sign, a flag). */
export interface CameraMaskDef {
  id: string;
  label: string;
  /** Polygon in picture coordinates, 0..1 from the top left. */
  points: [number, number][];
  /** Only these classes are ignored there; none: all. */
  classes?: string[];
}

export interface CameraDef {
  id: string;
  label: string;
  zone?: string;
  /** Mount position in site coordinates (m): east and south of the site origin. */
  x: number;
  z: number;
  /** Absolute height of the mount base when it stands on a structure; omitted: on the ground. */
  mountY?: number;
  mastHeight: number;
  /** Compass bearing of the view, degrees (0 north, 90 east). */
  heading: number;
  /** Degrees below the horizon (negative looks up). */
  tilt: number;
  /** Vertical field of view, degrees (16:9 picture). */
  fov: number;
  /** How far the analytics are trusted, m. */
  range: number;
  /** Distance to the point the camera is watching, m (PTZ home position). Default: 60% of range. */
  focus?: number;
  ptz: boolean;
  /** Analytics profile shown on the feed, e.g. "PPE check". */
  profile?: string;
  profileLabel?: string;
  stream?: CameraStreamDef;
  /** Link to the recording in the video management system. */
  vmsUrl?: string;
  masks?: CameraMaskDef[];
  enabled: boolean;
}

/** What one detection class becomes. */
export interface VaClassRule {
  class: string;
  label: string;
  /** alert: also opens an Alert; record: counted, reviewable and sent as an event; ignore: dropped. */
  output: 'alert' | 'record' | 'ignore';
  severity: 'critical' | 'warning' | 'info';
  /** 0..1 */
  minConfidence: number;
  /** No new alert for the same camera and class within this many seconds. */
  cooldownSeconds?: number;
}

/** A video-analytics engine: detections arrive on a source stream and become records and alerts. */
export interface VaEngineDef {
  id: string;
  label: string;
  source: string;
  stream: string;
  /** Where each value is in a detection record. */
  fields: { camera: string; class: string; confidence: string; box?: string; time?: string; track?: string };
  classes: VaClassRule[];
  /** Stricter or looser thresholds for one camera. */
  overrides?: { camera: string; class?: string; minConfidence: number }[];
  enabled: boolean;
}

/** A detection after the engine's rules: what is counted, reviewed and sent. */
export interface VaDetection {
  id: string;
  engine: string;
  camera: string;
  class: string;
  label: string;
  confidence: number;
  /** x, y, w, h in picture coordinates (0..1). */
  box?: [number, number, number, number];
  at: number;
  track?: string;
  output: 'alert' | 'record';
  alertId?: string;
}

// ───────────────────────── site and 3D ─────────────────────────

/**
 * The site's coordinate reference. Scene coordinates are metres from `origin`:
 * x east, z south, y up. Every coordinate typed or imported (lat/lon, UTM, a
 * local site grid) is converted through it.
 */
export interface SiteCrsDef {
  datum: 'WGS 84';
  projection: 'UTM';
  zone: number;
  hemisphere: 'N' | 'S';
  origin: { easting: number; northing: number; elevation: number };
  /**
   * A local site grid, if the site uses one: grid = offset + scale × rotate(utm − anchor).
   * rotation: degrees from UTM grid north to site grid north, clockwise.
   */
  localGrid?: { label: string; anchorEasting: number; anchorNorthing: number; gridEasting: number; gridNorthing: number; rotation: number; scale: number };
}

export type AssetKind = 'model' | 'imagery' | 'elevation';

/** Applied to an uploaded model before optimising: the apps load models in metres, y up, +x forward, origin on the ground under the centre. */
export interface ModelNormalise {
  /** Metres per file unit (0.001 for millimetres). */
  unit: number;
  up: 'y' | 'z';
  forward: '+x' | '-x' | '+z' | '-z';
  /** base: origin moved to the ground under the centre of the model. */
  pivot: 'base' | 'file';
}

/** A file in the site's asset library (stored apart from the definitions; referenced by key). */
export interface AssetDef {
  id: string;
  label: string;
  kind: AssetKind;
  /** The optimised file the apps load. */
  file: { key: string; name: string; bytes: number; format: string };
  /** What was uploaded (kept, so a model can be normalised again). */
  original?: { name: string; bytes: number; format: string; key?: string };
  version: number;
  source?: string;
  licence?: string;
  /** Survey or capture date (YYYY-MM-DD) for imagery and elevation. */
  date?: string;
  addedAt: number;
  model?: {
    triangles: number;
    meshes: number;
    materials: number;
    textures: number;
    /** Size after normalisation (m): along forward, across, up. */
    size: [number, number, number];
    /** A lighter copy for distance. */
    lod?: { key: string; triangles: number; bytes: number };
    /** How the upload was turned into site units and axes (baked into the file). */
    normalise?: ModelNormalise;
  };
  raster?: {
    /** Site coordinates (m) of the picture's edges. */
    bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
    width: number;
    height: number;
    /** Elevation rasters: lowest and highest value (m above the datum). */
    elevation?: { min: number; max: number };
    /** Elevation rasters: the heights (Float32, row by row from the north-west), for volumes. */
    grid?: { key: string; width: number; height: number };
  };
}

/** A fixed asset placed on the site: a model at a position, optionally standing for an object. */
export interface PlacementDef {
  id: string;
  label: string;
  assetId: string;
  /** The ontology object it represents (clicks open its card). */
  objectId?: string;
  x: number;
  z: number;
  /** Absolute elevation (scene m); omitted: stands on the terrain. */
  y?: number;
  /** Compass bearing of the model's front, degrees. */
  heading: number;
  pitch?: number;
  roll?: number;
  scale: number;
  enabled: boolean;
}

/** Which dated imagery or survey is shown in the twin. */
export interface SiteLayersDef {
  imagery?: string;
  elevation?: string;
  /** 0..1 */
  opacity?: number;
}

/** An area drawn on the map: exclusion zone, speed zone, or a named area. Vehicles are checked against it. */
export interface GeofenceDef {
  id: string;
  label: string;
  kind: 'exclusion' | 'speed' | 'area';
  /** Polygon in site coordinates (x east, z south), metres. */
  points: [number, number][];
  /** Speed zones: km/h. */
  speedLimit?: number;
  /** Object types it applies to (none: every type with a position). */
  objectTypes?: string[];
  severity?: 'critical' | 'warning' | 'info';
  enabled: boolean;
}

/** Where an object with a fixed place stands on the site (for types with display.position fixed). */
export interface PinDef {
  objectId: string;
  /** The twin type it belongs to (so a pin shows before the object's first data). */
  type?: string;
  x: number;
  z: number;
  /** Compass bearing of its front, degrees. */
  heading?: number;
}

export interface SiteDef {
  /** The site's name, as screens show it ("Block A · Pit-to-Port"). */
  name?: string;
  /** The site's time zone (IANA, e.g. "Asia/Makassar"), for its clock and shifts. */
  timeZone?: string;
  crs: SiteCrsDef;
  assets: AssetDef[];
  placements: PlacementDef[];
  /** Fixed spots of objects drawn by their type's display. */
  pins?: PinDef[];
  layers: SiteLayersDef;
  geofences: GeofenceDef[];
}

export interface PackageDef {
  id: string;
  name: string;
  version: string;
  description?: string;
  interfaces: InterfaceDef[];
  objectTypes: ObjectTypeDef[];
  linkTypes: LinkTypeDef[];
  /** The object register: objects named with their fixed details (step 1 of the twin). */
  objects?: RegisteredObject[];
  /** Templates of parts and relations. */
  kits?: KitDef[];
  /** Folders inside objects in the data browser (built-in ones first, kits after). */
  dataPackages?: DataPackageDef[];
  /** Where people placed nodes on the Studio's flow canvas (node id → position). */
  canvas?: { positions: Record<string, { x: number; y: number }> };
  historian?: HistorianDef;
  actionTypes: ActionTypeDef[];
  rules: RuleDef[];
  kpis: KpiDef[];
  sources: SourceDef[];
  mappings: MappingDef[];
  /** API clients and webhooks of the workspace (optional: packages ship none). */
  integrations?: IntegrationsDef;
  /** Cameras of the site (placement, stream, masks). */
  cameras?: CameraDef[];
  /** Video-analytics engines and their class rules. */
  vaEngines?: VaEngineDef[];
  /** Coordinates, 3D asset library, placements, imagery and geofences. */
  site?: SiteDef;
  /** On-site agents and the relay they connect through. */
  agents?: AgentDef[];
  relay?: RelayDef;
  /** How the site operates: its stages in order and what moves between them (the Studio's Operations view). */
  operations?: OperationsDef;
}

/** A value read from one object, shown with that property's own label and unit unless given here. */
export interface OperationFigure {
  objectId: string;
  property: string;
  label?: string;
}

/** One stage of the operation (a pit, a plant, a port) and what works there. */
export interface OperationStageDef {
  id: string;
  label: string;
  description?: string;
  /** What works here: every object of a type, or only those whose property matches a pattern (case-insensitive). */
  members: { type: string; where?: { property: string; matches: string } }[];
  /** Figures for the stage, e.g. coal mined today. */
  figures?: OperationFigure[];
}

/** What moves from one stage to the next (or off the site when `to` is left out). */
export interface OperationFlowDef {
  from: string;
  to?: string;
  /** The material, e.g. "ROM coal". */
  label: string;
  /** How fast it moves now. */
  rate?: OperationFigure;
  /** How much has moved today. */
  total?: OperationFigure;
  /** The types that carry it. */
  carriedBy?: string[];
}

export interface OperationsDef {
  stages: OperationStageDef[];
  flows: OperationFlowDef[];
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
  /** Entity the record is about, if any (asset id, sensor tag…). */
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
  /** When each property last got a value (ms). */
  propsAt?: Record<string, number>;
  /** Which device measured each property, when it is not the object itself (a tracker's position on its truck). */
  propsVia?: Record<string, string>;
}

/**
 * An object of the register: it exists before its data arrives, with its
 * fixed details. Where it stands on the site is its pin (site.pins).
 */
export interface RegisteredObject {
  id: string;
  /** Twin type id. */
  type: string;
  name?: string;
  /** Attribute values by property id. */
  attributes?: Record<string, unknown>;
  /** Its relations to other objects. */
  links?: ObjectLink[];
  /** The kit and slot it was made from, if any. */
  kit?: { id: string; slot?: string; host?: string };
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
  category: 'sensors' | 'database' | 'api' | 'files' | 'cameras' | 'video-analytics' | 'erp' | 'forms' | 'external' | 'network' | 'demo';
  description: string;
  /** JSON Schema of the settings; the setup form is generated from it. */
  settingsSchema: Record<string, unknown>;
  capabilities: ConnectorCapability[];
  runsOn: ('cloud' | 'agent' | 'browser')[];
}

// ───────────────────────── on-site agents ─────────────────────────

/** The agent version this platform build ships (agents report theirs; older ones are offered an update). */
export const AGENT_VERSION = '0.7.0';

/**
 * A program installed on the site network (Docker) that reads local
 * systems: PLCs over OPC UA and Modbus, plant databases, cameras. It only
 * dials out, to the relay; nothing on site has to accept connections.
 */
export interface AgentDef {
  id: string;
  label: string;
  location?: string;
  /** SHA-256 (hex) of the agent's public key, once its pairing was approved. */
  keyFingerprint?: string;
  /** An open pairing: SHA-256 (hex) of the one-time code and when it stops working (ms). */
  pairing?: { codeHash: string; expiresAt: number };
  /** Most the agent keeps on disk while the link is down (MB). */
  bufferMb?: number;
  enabled: boolean;
}

/** Where agents and the platform meet. Only outbound connections from both sides. */
export interface RelayDef {
  /** wss:// address of the relay (ws:// only for local development). */
  url: string;
  /** The workspace's relay key (platform side), from the secret store. */
  key?: SecretRef;
}

/** What an agent is told to run. */
export interface AgentConfig {
  agentId: string;
  label: string;
  sources: SourceDef[];
  /** Cameras whose RTSP stream the agent relays as HLS. */
  cameras: { id: string; label: string; url: string; username?: string; password?: SecretRef; transcode?: boolean }[];
  bufferMb: number;
  /** Latest agent version known to the platform. */
  latestVersion: string;
}

export interface AgentCameraStatus {
  state: 'ok' | 'starting' | 'down';
  lastSegmentAt: number | null;
  segments: number;
  codec?: string;
  error?: string;
}

export interface AgentHealth {
  version: string;
  startedAt: number;
  host: { name: string; os: string; arch: string; cpus: number; memMb: number; container: boolean };
  /** Share of one CPU used by the agent over the last interval (0..n). */
  cpu: number;
  /** Resident memory of the agent (MB). */
  rssMb: number;
  buffer: { records: number; bytes: number; oldest: number | null; dropped: number; capMb: number };
  sources: SourceStatus[];
  cameras: Record<string, AgentCameraStatus>;
  link: { connectedAt: number | null; reconnects: number; rttMs: number | null };
}

/** Agent → platform (through the relay). */
export type AgentMessage =
  | { t: 'hello'; agentId: string; publicKey: string; fingerprint: string; pairingCode?: string; version: string; host: AgentHealth['host']; bufferId: string }
  | { t: 'proof'; signature: string }
  | { t: 'records'; bufferId: string; seq: number; envelopes: Envelope[] }
  | { t: 'health'; health: AgentHealth }
  | { t: 'reply'; id: string; ok: boolean; result?: unknown; error?: string }
  | { t: 'pong'; at: number };

/** Operations the Studio can ask an agent to run. */
export type AgentCall =
  | { op: 'test'; source: SourceDef }
  | { op: 'discover'; source: SourceDef }
  | { op: 'netcheck' }
  | { op: 'logs' }
  | { op: 'restart' }
  | { op: 'find-cameras'; seconds?: number }
  /** A request to an ERP inside the site network; the agent adds the credentials it holds. */
  | { op: 'erp'; system: ErpSystemDef; request: ErpRequest };

/** Platform → agent (through the relay). */
export type PlatformMessage =
  | { t: 'challenge'; nonce: string }
  | { t: 'welcome'; config: AgentConfig }
  | { t: 'config'; config: AgentConfig }
  | { t: 'pending'; message: string }
  | { t: 'reject'; reason: string }
  | { t: 'ack'; bufferId: string; seq: number }
  | { t: 'call'; id: string; call: AgentCall }
  | { t: 'ping'; at: number }
  | { t: 'waiting'; reason: string };

/** A camera found on the site network (WS-Discovery / ONVIF). */
export interface FoundCamera {
  address: string;
  xaddrs: string[];
  name?: string;
  hardware?: string;
  location?: string;
}

// ───────────────────────── industry vocabulary ─────────────────────────

/** Where a recipe sits in the Add catalogue. */
export type RecipeGroup = 'Vehicles' | 'Equipment' | 'Sensors' | 'IT & network' | 'Safety' | 'People';

/** How the twin hears from what is being added, in the user's words. */
export type RecipeConnect =
  /** Paste one line on the machine (servers). */
  | { kind: 'line'; what: string }
  /** Type the gateway's address into the device (trackers, sensors, AI boxes). */
  | { kind: 'device'; ask: { label: string; placeholder: string; hint: string }; settings: [string, string][]; where: string }
  /** The site gateway reads it on the site network: only its address is asked. */
  | { kind: 'read'; ask: { label: string; placeholder: string; hint: string }; found: string }
  /** People enter it. */
  | { kind: 'people'; how: 'list' | 'form'; ask: string };

/** A value on a recipe's card (the preview simulates it around `base`). */
export interface RecipeValue {
  label: string;
  unit?: string;
  base: number;
  jitter: number;
  decimals?: number;
  warn?: number;
}

/**
 * A ready-made kind of thing to add: everything the twin needs (connection,
 * type, card, alerts, 3D look), so the user answers only what, where and how
 * we hear from it.
 */
export interface AddRecipe {
  id: string;
  group: RecipeGroup;
  label: string;
  icon: string;
  about: string;
  keywords: string[];
  /** Id prefix for the suggested asset id. */
  prefix: string;
  /** Moves with its GPS (else: a fixed place on the map). */
  moves: boolean;
  connect: RecipeConnect;
  values: RecipeValue[];
  alerts: string[];
  look: string;
  /** What an engineer finds under Customize. */
  makes: string[];
  /** The usual reason it does not show up, and the fix, in one sentence. */
  trouble: string;
}

/** A named place on the site to put an asset near (site metres). */
export interface Landmark {
  label: string;
  x: number;
  z: number;
}

/**
 * The words of one industry. Studio itself speaks in general terms (asset,
 * vehicle, equipment, site); an industry package adds its own words here, so
 * the same Studio serves a mine, a port, a factory or a farm.
 */
export interface IndustryVocabulary {
  /** The industry, as shown to people ("Coal mining"). */
  industry: string;
  /** The product's name on screens ("OculusMining"). */
  productName: string;
  /** Extra search synonyms; the first word of each group names it. */
  synonyms: string[][];
  /** Search examples shown before anything is typed. */
  examples: string[];
  /** The search box's hint, e.g. "integrate a dump truck OBD". */
  searchHint: string;
  /** A few of its things, for help text: "trucks, crushers, barges". */
  thingsExample: string;
  /** Recipes for this industry's own things, added to the general ones. */
  recipes: AddRecipe[];
  /** Named places on the site. */
  landmarks: Landmark[];
  /** Areas of the site that cameras and assets are filed under (id is what a camera's `zone` holds). */
  areas: { id: string; label: string }[];
  /** Types people drive or operate besides those with the vehicle interface (excavators, loaders). */
  drivenTypes: string[];
  /** Target cycle time in minutes per vehicle type, for the trips panel (types without one are not listed). */
  cycleTargets: Record<string, number>;
  /** How this industry prefixes asset ids, per type (haul-truck → HT gives HT-01). */
  idPrefixes: Record<string, string>;
  /** Vehicle types with an OBD-II port (road vehicles); the others are read over J1939. */
  obdTypes: string[];
}
