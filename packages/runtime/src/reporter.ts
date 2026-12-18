import type { GeofenceStats } from './geofences';
import type { RuleStats } from './rules';
import type { HistorianStats } from './historian';
import type { AgentLive, RelayStatus } from './agents';
import { steadyInterval } from './timer';
import type { AuditEntry, Level, OutboxItem, OwnerConflict, PipelineStats, SourceStatus, VaDetection, WebhookDelivery } from '@platform/contracts';
import type { VaEngineStats } from './video';
import type { ApiLogEntry } from './api';
import type { WebhookStats } from './webhooks';
import type { Platform } from './platform';

/**
 * What a running runtime tells the Studio: source health with sample records,
 * object counts, one sample object per type, unmapped streams and recent
 * actions. On a real site the runtime (server or on-site agent) sends this to
 * the platform core; in the browser demo it goes over a BroadcastChannel and
 * localStorage to Studio tabs on the same site.
 */
export interface RuntimeReport {
  at: number;
  workspace: string;
  definitionVersion: number;
  runtime: string;
  sources: SourceStatus[];
  counts: Record<string, number>;
  /** One object per type: id and properties (JSON-safe), for previews. */
  samples: Record<string, { id: string; props: Record<string, unknown>; calc?: Record<string, unknown> }>;
  /** Object ids per type (types with up to 300 objects, not alerts): so the Studio can tell a new id from a taken one. */
  ids?: Record<string, string[]>;
  /** When each of those objects last changed (ms), same types as `ids`. */
  seen?: Record<string, Record<string, number>>;
  /** Each object at a glance (same types as `ids`): its area, its status and the worst level on its card. */
  glance?: Record<string, Record<string, ObjectGlance>>;
  /** Open alerts (newest first, at most 60): what they are about and how bad. */
  openAlerts?: { id: string; entityId?: string; severity?: string; title?: string }[];
  /** The objects the Studio is looking at (watchObjects): values, when each was set, and calculated values. */
  objects?: Record<string, WatchedObject>;
  unmapped: [string, number][];
  /** Mapping id → records skipped because the id belongs to another type. */
  conflicts?: [string, { count: number; example: string; otherType: string }][];
  /** Mapping id → counters since `pipelinesSince` (restart with each published version). */
  pipelines?: Record<string, PipelineStats>;
  pipelinesSince?: number;
  audit: AuditEntry[];
  /** Outbound integrations, when started. */
  webhooks?: { deliveries: WebhookDelivery[]; stats: Record<string, WebhookStats> };
  api?: ApiLogEntry[];
  /** Video analytics: counters per engine and recent detections (with whether a still is kept). */
  video?: { stats: Record<string, VaEngineStats>; recent: (VaDetection & { still?: boolean })[] };
  /** Geofence id → who is inside now, entries and alerts since the runtime started. */
  geofences?: Record<string, GeofenceStats & { ids: string[] }>;
  /** ERP write-back requests (newest last). */
  outbox?: OutboxItem[];
  /** Values held for review because another system owns the property. */
  reviews?: OwnerConflict[];
  /** Rule id → what it watches, what is active and how many alerts it opened. */
  rules?: Record<string, RuleStats>;
  /** What the historian keeps. */
  historian?: HistorianStats;
  /** The relay link and every on-site agent: state, pairing requests, health. */
  agents?: { relay: RelayStatus; agents: Record<string, AgentLive> };
}

export interface ObjectGlance {
  zone?: string;
  status?: string;
  level?: Level;
  /** When a reading on the card is worse than the status: which, e.g. "Speed 25.6 km/h". */
  why?: string;
  /** Values that name another object (a relation's property, e.g. loader: "EX-01"), so the Studio can draw who points at whom. */
  refs?: Record<string, string>;
}

export interface WatchedObject {
  type: string;
  props: Record<string, unknown>;
  propsAt: Record<string, number>;
  /** Which device measured each property, when not the object itself. */
  propsVia?: Record<string, string>;
  updatedAt: number;
  health?: 'up' | 'down' | 'unknown';
  /** When down: the objects that caused it. */
  cause?: string[];
  calc: Record<string, unknown>;
  calcErrors?: Record<string, string>;
}

const key = (ws: string) => `platform.runtime.${ws}`;
const watchKey = (ws: string) => `platform.watch.${ws}`;
/** At most this many objects are watched at once. */
const MAX_WATCHED = 40;

/** Ask the running twin to report these objects in full (the Studio calls this for what it shows). */
export function watchObjects(workspace: string, ids: string[]) {
  try {
    localStorage.setItem(watchKey(workspace), JSON.stringify({ ids: [...new Set(ids)].slice(0, MAX_WATCHED), at: Date.now() }));
  } catch {
    /* storage unavailable: nothing is watched */
  }
}

/** Watch these too, keeping what is already watched (a search asking about an object over a page that shows others). */
export function watchMore(workspace: string, ids: string[]) {
  const now = watched(workspace);
  const add = ids.filter((id) => !now.includes(id));
  // The newest asked for go first: they survive the limit.
  if (add.length) watchObjects(workspace, [...add, ...now]);
}

function watched(workspace: string): string[] {
  try {
    const w = JSON.parse(localStorage.getItem(watchKey(workspace)) ?? 'null') as { ids: string[]; at: number } | null;
    // A Studio closed long ago stops costing anything.
    return w && Date.now() - w.at < 10 * 60_000 ? w.ids.slice(0, MAX_WATCHED) : [];
  } catch {
    return [];
  }
}

function watchedObjects(p: Platform, ids: string[]): Record<string, WatchedObject> {
  const out: Record<string, WatchedObject> = {};
  for (const id of ids) {
    const o = p.objects.get(id);
    if (!o) continue;
    const t = p.registry.objectType(o.type);
    const calc: Record<string, unknown> = {};
    const calcErrors: Record<string, string> = {};
    for (const pr of t?.properties ?? []) {
      if (!pr.derive) continue;
      try {
        calc[pr.id] = p.read(id, pr.id);
      } catch (e) {
        calcErrors[pr.id] = e instanceof Error ? e.message : String(e);
      }
    }
    const health = p.health(id);
    const cause = health === 'down' ? p.rootCause(id).filter((x) => x !== id) : [];
    out[id] = { type: o.type, props: o.props, propsAt: o.propsAt ?? {}, ...(o.propsVia ? { propsVia: o.propsVia } : {}), updatedAt: o.updatedAt, health, ...(cause.length ? { cause } : {}), calc, ...(Object.keys(calcErrors).length ? { calcErrors } : {}) };
  }
  return out;
}

function jsonSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const safeRead = (p: Platform, id: string, prop: string) => {
  try {
    return p.read(id, prop);
  } catch {
    return undefined;
  }
};

const RANK: Record<Level, number> = { ok: 0, warn: 1, alarm: 2 };

/** An object's area, status and worst level, as its card in Vision shows them. */
function glanceOf(p: Platform, id: string, refProps: string[] = []): ObjectGlance {
  let c;
  try {
    c = p.describe(id);
  } catch {
    return {};
  }
  if (!c) return {};
  let level = c.statusLevel;
  let why: string | undefined;
  for (const m of c.metrics)
    if (m.level && (!level || RANK[m.level] > RANK[level])) {
      level = m.level;
      if (m.level !== 'ok') why = `${m.label} ${m.value}${m.unit ? ` ${m.unit}` : ''}`;
    }
  const o = p.objects.get(id);
  const refs: Record<string, string> = {};
  for (const k of refProps) {
    const v = o?.props[k];
    if (typeof v === 'string' && v) refs[k] = v;
  }
  return { ...(c.zone ? { zone: c.zone } : {}), ...(c.status ? { status: c.status } : {}), ...(level ? { level } : {}), ...(why ? { why } : {}), ...(Object.keys(refs).length ? { refs } : {}) };
}

export function buildReport(p: Platform, workspace: string, runtime: string, watch: string[] = []): RuntimeReport {
  const counts: Record<string, number> = {};
  const samples: RuntimeReport['samples'] = {};
  const ids: Record<string, string[]> = {};
  const seen: Record<string, Record<string, number>> = {};
  const glance: Record<string, Record<string, ObjectGlance>> = {};
  for (const t of p.objects.types()) {
    const list = p.objects.list(t);
    counts[t] = list.length;
    if (t !== 'alert' && list.length <= 300) {
      ids[t] = list.map((o) => o.id);
      seen[t] = Object.fromEntries(list.map((o) => [o.id, o.updatedAt]));
      const td = p.registry.objectType(t);
      // Properties that name another object: those relations resolve by (on the type or a shared set it has).
      const refProps = [...new Set(p.registry.definition.linkTypes.filter((l) => l.resolve.by === 'property' && (l.from === t || td?.interfaces?.includes(l.from))).map((l) => (l.resolve as { property: string }).property))];
      glance[t] = Object.fromEntries(list.map((o) => [o.id, glanceOf(p, o.id, refProps)]));
    }
    // The most recently updated object of the type is the most useful preview.
    let best = list[0];
    for (const o of list) if (o.updatedAt > best.updatedAt) best = o;
    if (best) {
      // Calculated values of the sample too: they are worked out on read, not stored.
      const derived = p.registry.objectType(t)?.properties.filter((x) => x.derive) ?? [];
      const calc = derived.length ? Object.fromEntries(derived.map((x) => [x.id, safeRead(p, best.id, x.id)])) : undefined;
      samples[t] = { id: best.id, props: best.props, ...(calc ? { calc } : {}) };
    }
  }
  return jsonSafe({
    at: Date.now(),
    workspace,
    definitionVersion: p.registry.current.version,
    runtime,
    sources: p.sourceStatus(),
    counts,
    samples,
    ids,
    seen,
    glance,
    openAlerts: p.objects
      .list('alert')
      .filter((a) => a.props.status === 'open')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 60)
      .map((a) => ({ id: a.id, entityId: a.props.entityId as string | undefined, severity: a.props.severity as string | undefined, title: a.props.title as string | undefined })),
    ...(watch.length ? { objects: watchedObjects(p, watch) } : {}),
    unmapped: [...p.mapping.unmapped.entries()],
    conflicts: [...p.mapping.conflicts.entries()],
    pipelines: Object.fromEntries(p.mapping.stats),
    pipelinesSince: p.mapping.since,
    audit: p.audit.slice(-25),
    outbox: p.outbox.items.slice(-60).map((x) => ({ ...x, response: x.response && { ...x.response, body: JSON.stringify(x.response.body ?? null).slice(0, 600) } })),
    reviews: [...p.mapping.reviews.values()].slice(-50),
    rules: Object.fromEntries(p.rules.stats),
    historian: p.historian.stats(),
  });
}

/** Publish reports every `everyMs` while the runtime runs. Returns a stop function. */
export function startBrowserReporter(p: Platform, workspace: string, runtime = 'Vision (browser)', everyMs = 2000, extra?: () => Partial<RuntimeReport>) {
  const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(key(workspace)) : null;
  const send = () => {
    const r = { ...buildReport(p, workspace, runtime, watched(workspace)), ...(extra ? JSON.parse(JSON.stringify(extra())) : {}) };
    ch?.postMessage(r);
    try {
      localStorage.setItem(key(workspace), JSON.stringify(r));
    } catch {
      /* storage full: live channel still works */
    }
  };
  send();
  const stop = steadyInterval(send, everyMs);
  return () => {
    stop();
    ch?.close();
  };
}

/** Latest stored report (may be old if no runtime is open). */
export function readRuntimeReport(workspace: string): RuntimeReport | null {
  try {
    const raw = localStorage.getItem(key(workspace));
    return raw ? (JSON.parse(raw) as RuntimeReport) : null;
  } catch {
    return null;
  }
}

export function onRuntimeReport(workspace: string, cb: (r: RuntimeReport) => void) {
  const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(key(workspace)) : null;
  const onMsg = (e: MessageEvent<RuntimeReport>) => cb(e.data);
  ch?.addEventListener('message', onMsg);
  return () => {
    ch?.removeEventListener('message', onMsg);
    ch?.close();
  };
}
