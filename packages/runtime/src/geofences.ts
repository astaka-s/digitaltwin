import type { GeofenceDef, ObjectRecord, PackageDef } from '@platform/contracts';
import { inPolygonXZ } from './geo';
import type { ObjectStore } from './objectStore';

/** Speeding must last this long inside a speed zone before it alerts (GPS jitter, braking at the zone edge). */
export const SPEED_HOLD_MS = 3000;

export interface GeofenceStats {
  inside: number;
  entries: number;
  alerts: number;
}

/**
 * Checks every object with a position against the site's geofences as it
 * moves. Entering an exclusion zone opens an alert; going faster than a speed
 * zone's limit opens one (once per pass through the zone). Who is inside each
 * fence is kept for the Studio and the Console.
 */
export class GeofenceMonitor {
  private fences: GeofenceDef[] = [];
  /** fence id → object ids inside */
  readonly inside = new Map<string, Set<string>>();
  readonly stats = new Map<string, GeofenceStats>();
  /** fence|object → already alerted during this pass */
  private alerted = new Set<string>();
  /** fence|object → when it first went over the limit (speeding must last SPEED_HOLD_MS). */
  private overSince = new Map<string, number>();
  private seq = 0;
  private off: () => void;

  constructor(private objects: ObjectStore) {
    this.off = objects.subscribe((c) => {
      if (!this.fences.length) return;
      for (const id of c.updated) this.check(id);
      for (const id of c.created) this.check(id);
    });
  }

  load(def: PackageDef) {
    this.fences = (def.site?.geofences ?? []).filter((f) => f.enabled && f.points.length >= 3);
    const ids = new Set(this.fences.map((f) => f.id));
    for (const k of [...this.inside.keys()]) if (!ids.has(k)) this.inside.delete(k);
    for (const f of this.fences) {
      if (!this.inside.has(f.id)) this.inside.set(f.id, new Set());
      if (!this.stats.has(f.id)) this.stats.set(f.id, { inside: 0, entries: 0, alerts: 0 });
    }
    // Place everything that already has a position, without alerting.
    for (const t of this.objects.types()) for (const o of this.objects.list(t)) this.check(o.id, true);
  }

  stop() {
    this.off();
  }

  private check(id: string, quiet = false) {
    const o = this.objects.get(id);
    if (!o || o.type === 'alert' || o.type === 'camera') return;
    const pos = o.props.position;
    if (!Array.isArray(pos) || pos.length < 3) return;
    const [x, , z] = pos as number[];
    for (const f of this.fences) {
      if (f.objectTypes?.length && !f.objectTypes.includes(o.type)) continue;
      const set = this.inside.get(f.id)!;
      const st = this.stats.get(f.id)!;
      const was = set.has(id);
      const now = inPolygonXZ(x, z, f.points);
      const key = `${f.id}|${id}`;
      if (now && !was) {
        set.add(id);
        st.entries++;
        if (!quiet && f.kind === 'exclusion') this.alert(f, o, `${o.id} entered ${f.label}.`, key);
      } else if (!now && was) {
        set.delete(id);
        this.alerted.delete(key);
        this.overSince.delete(key);
      }
      if (now && !quiet && f.kind === 'speed' && f.speedLimit !== undefined) {
        const v = Number(o.props.speedKmh);
        if (v > f.speedLimit + 0.5) {
          const t = Date.now();
          const since = this.overSince.get(key) ?? t;
          this.overSince.set(key, since);
          if (t - since >= SPEED_HOLD_MS) this.alert(f, o, `${o.id} at ${v.toFixed(0)} km/h in ${f.label} (limit ${f.speedLimit} km/h) for ${Math.round((t - since) / 1000)} s.`, key);
        } else this.overSince.delete(key);
      }
      st.inside = set.size;
    }
  }

  private alert(f: GeofenceDef, o: ObjectRecord, detail: string, key: string) {
    if (this.alerted.has(key)) return;
    this.alerted.add(key);
    this.stats.get(f.id)!.alerts++;
    const t = Date.now();
    const id = `GF-${t.toString(36).toUpperCase()}${++this.seq % 10}`;
    this.objects.upsert(
      'alert',
      id,
      {
        kind: f.kind === 'speed' ? 'geofence-speed' : 'geofence-entry',
        title: f.kind === 'speed' ? `Over the speed limit · ${o.id}` : `In ${f.label} · ${o.id}`,
        detail,
        severity: f.severity ?? (f.kind === 'exclusion' ? 'critical' : 'warning'),
        zone: o.props.zone ?? 'haul',
        position: o.props.position,
        entityId: o.id,
        raisedAt: t,
        confidence: 1,
        source: `Geofence · ${f.label}`,
        autoClear: false,
        status: 'open',
      },
      t,
    );
  }
}
