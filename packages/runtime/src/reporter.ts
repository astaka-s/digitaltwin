import type { GeofenceStats } from './geofences';
import type { RuleStats } from './rules';
import type { HistorianStats } from './historian';
import type { AgentLive, RelayStatus } from './agents';
import { steadyInterval } from './timer';
import type { AuditEntry, OutboxItem, OwnerConflict, PipelineStats, SourceStatus, VaDetection, WebhookDelivery } from '@platform/contracts';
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

export function buildReport(p: Platform, workspace: string, runtime: string, watch: string[] = []): RuntimeReport {
  const counts: Record<string, number> = {};
  const samples: RuntimeReport['samples'] = {};
  const ids: Record<string, string[]> = {};
  const seen: Record<string, Record<string, number>> = {};
  for (const t of p.objects.types()) {
    const list = p.objects.list(t);
    counts[t] = list.length;
    if (t !== 'alert' && list.length <= 300) {
      ids[t] = list.map((o) => o.id);
      seen[t] = Object.fromEntries(list.map((o) => [o.id, o.updatedAt]));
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
