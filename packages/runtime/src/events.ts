import type { EventType, Level, ObjectRecord, PlatformEvent } from '@platform/contracts';
import { levelOf } from './describe';
import type { Platform } from './platform';

/**
 * Platform events from what happens to objects: created, changed, a status
 * level crossing (ok → warn → alarm and back), alerts opening and closing,
 * and actions. Webhooks, integrations and (later) rules subscribe here. It
 * only does work while something listens.
 */
export const EVENT_TYPES: { type: EventType; label: string; doc: string }[] = [
  { type: 'level.changed', label: 'Status level changed', doc: 'A value crossed its warning or alarm level, or returned to normal, and stayed there for 3 seconds (e.g. engine coolant over 105 °C).' },
  { type: 'alert.opened', label: 'Alert opened', doc: 'A new alert: overspeed, fatigue, slope movement, hot spot, …' },
  { type: 'alert.closed', label: 'Alert closed', doc: 'An alert was acknowledged by a person or cleared itself.' },
  { type: 'action.executed', label: 'Action executed', doc: 'Someone (or a system) ran an action, e.g. acknowledged an alert.' },
  { type: 'object.created', label: 'Object created', doc: 'A new object appeared, e.g. a new truck from the fleet system.' },
  { type: 'detection.created', label: 'Camera detection', doc: 'A video-analytics engine saw something that passed its rules: a person without a hard hat, smoke, a spill. Alert classes also open an alert.' },
  { type: 'object.changed', label: 'Object changed', doc: 'Any property of an object changed. Frequent: use a throttle and a condition.' },
];

let seq = 0;
/** How long a new status level must hold before level.changed is sent. */
export const SETTLE_MS = 3000;
const iso = (t: number) => new Date(t).toISOString();

export class EventHub {
  private listeners = new Set<(e: PlatformEvent) => void>();
  private last = new Map<string, Record<string, unknown>>();
  private levels = new Map<string, Level | undefined>();
  /** A new level waiting to hold for SETTLE_MS before it is reported, so a value hovering at a limit does not flap. */
  private pending = new Map<string, { lv: Level; since: number; id: string }>();
  private off: (() => void)[] = [];

  constructor(
    private p: Platform,
    private workspace: string,
  ) {}

  subscribe(fn: (e: PlatformEvent) => void) {
    this.listeners.add(fn);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size) this.stop();
    };
  }

  private emit(type: EventType, o: ObjectRecord | undefined, data: Record<string, unknown>, time = Date.now()) {
    const e: PlatformEvent = {
      specversion: '1.0',
      id: `evt_${time.toString(36)}_${(++seq).toString(36)}`,
      type,
      source: o ? `/workspaces/${this.workspace}/objects/${o.type}/${o.id}` : `/workspaces/${this.workspace}`,
      subject: o?.id,
      time: iso(time),
      objectType: o?.type,
      data,
    };
    for (const l of this.listeners) l(e);
  }

  private start() {
    // Remember the current state so start-up does not fire a flood of "created" events.
    for (const t of this.p.objects.types()) for (const o of this.p.objects.list(t)) this.remember(o, false);
    this.off.push(
      this.p.objects.subscribe((c) => {
        for (const id of c.created) {
          const o = this.p.objects.get(id);
          if (!o) continue;
          this.emit('object.created', o, { object: snapshot(o) }, o.updatedAt);
          if (o.type === 'alert' && o.props.status !== 'closed') this.emit('alert.opened', o, alertData(o), o.updatedAt);
          this.remember(o, false);
        }
        for (const id of c.updated) {
          const o = this.p.objects.get(id);
          if (o) this.changed(o);
        }
      }),
      (() => {
        const t = setInterval(() => this.sweep(), 1000);
        return () => clearInterval(t);
      })(),
      this.p.video.onDetection((d) => this.emit('detection.created', this.p.objects.get(d.camera), { ...d }, d.at)),
      this.p.onAction((a) => this.emit('action.executed', a.objectIds[0] ? this.p.objects.get(a.objectIds[0]) : undefined, { action: a.action, actor: a.actor, ok: a.ok, objectIds: a.objectIds, params: a.params, message: a.message }, a.ts)),
    );
  }

  private stop() {
    this.off.forEach((f) => f());
    this.off = [];
    this.last.clear();
    this.levels.clear();
    this.pending.clear();
  }

  private sweep() {
    const now = Date.now();
    const due = new Set<string>();
    for (const p of this.pending.values()) if (now - p.since >= SETTLE_MS) due.add(p.id);
    for (const id of due) {
      const o = this.p.objects.get(id);
      if (o) this.checkLevels(o, true);
      else for (const k of [...this.pending.keys()]) if (k.startsWith(`${id}|`)) this.pending.delete(k);
    }
  }

  private remember(o: ObjectRecord, fire: boolean) {
    this.last.set(o.id, { ...o.props });
    this.checkLevels(o, fire);
  }

  private checkLevels(o: ObjectRecord, fire: boolean) {
    const t = this.p.registry.objectType(o.type);
    if (!t) return;
    for (const prop of t.properties) {
      if (!prop.thresholds && !prop.levelFn && !prop.enum?.some((e) => e.level)) continue;
      const v = prop.derive ? this.p.read(o.id, prop.id) : o.props[prop.id];
      const lv = levelOf(o, prop, v, this.p.functions, this.p.ctx);
      const k = `${o.id}|${prop.id}`;
      const was = this.levels.get(k);
      if (!fire || !was || !lv) {
        this.levels.set(k, lv);
        this.pending.delete(k);
        continue;
      }
      if (lv === was) {
        this.pending.delete(k);
        continue;
      }
      const p = this.pending.get(k);
      if (!p || p.lv !== lv) {
        this.pending.set(k, { lv, since: Date.now(), id: o.id });
        continue;
      }
      if (Date.now() - p.since < SETTLE_MS) continue;
      this.pending.delete(k);
      this.levels.set(k, lv);
      this.emit('level.changed', o, { property: prop.id, label: prop.label, unit: prop.unit, value: v, from: was, to: lv, heldSeconds: Math.round((Date.now() - p.since) / 1000), object: snapshot(o) });
    }
  }

  private changed(o: ObjectRecord) {
    const before = this.last.get(o.id) ?? {};
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(o.props)) if (!same(before[k], v)) changes[k] = { from: before[k], to: v };
    if (!Object.keys(changes).length) return;
    if (o.type === 'alert' && changes.status && o.props.status === 'closed') this.emit('alert.closed', o, { ...alertData(o), closedBy: o.props.closedBy, closedByUser: o.props.closedByUser }, o.updatedAt);
    this.emit('object.changed', o, { changes, object: snapshot(o) }, o.updatedAt);
    this.remember(o, true);
  }
}

const same = (a: unknown, b: unknown) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
const snapshot = (o: ObjectRecord) => ({ id: o.id, type: o.type, props: { ...o.props }, updatedAt: o.updatedAt });
const alertData = (o: ObjectRecord) => ({ alertId: o.id, ...o.props });
