import type { CameraDef, Envelope, PackageDef, VaClassRule, VaDetection, VaEngineDef } from '@platform/contracts';
import { getPath } from './infer';
import type { ObjectStore } from './objectStore';

/** Why a detection did or did not become a record. */
export interface VaCounters {
  received: number;
  unknownCamera: number;
  unknownClass: number;
  ignored: number;
  belowThreshold: number;
  masked: number;
  cooldown: number;
  records: number;
  alerts: number;
}

export interface VaEngineStats {
  total: VaCounters;
  byClass: Record<string, VaCounters>;
  byCamera: Record<string, VaCounters>;
  since: number;
}

const zero = (): VaCounters => ({ received: 0, unknownCamera: 0, unknownClass: 0, ignored: 0, belowThreshold: 0, masked: 0, cooldown: 0, records: 0, alerts: 0 });

/** Direction of a camera's view on the ground plane (scene: +x east, +z south). */
export function cameraAim(c: Pick<CameraDef, 'x' | 'z' | 'heading' | 'focus' | 'range'>) {
  const h = (c.heading * Math.PI) / 180;
  const d = c.focus ?? c.range * 0.6;
  return { x: c.x + Math.sin(h) * d, z: c.z - Math.cos(h) * d };
}

/** Point in polygon (ray casting), coordinates 0..1. */
export function inPolygon(x: number, y: number, pts: [number, number][]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The threshold that applies to a class on one camera. */
export function thresholdFor(e: VaEngineDef, rule: VaClassRule, camera: string) {
  const o = e.overrides?.find((x) => x.camera === camera && x.class === rule.class) ?? e.overrides?.find((x) => x.camera === camera && !x.class);
  return o?.minConfidence ?? rule.minConfidence;
}

const asBox = (v: unknown): VaDetection['box'] => {
  if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number')) return v as [number, number, number, number];
  if (v && typeof v === 'object') {
    const b = v as Record<string, number>;
    if ([b.x, b.y, b.w, b.h].every((n) => typeof n === 'number')) return [b.x, b.y, b.w, b.h];
  }
  return undefined;
};

/**
 * Video analytics: detections from an engine's source stream are checked
 * against the engine's rules (camera known and on, class rule, confidence
 * threshold with per-camera overrides, masks, cooldown) and become records
 * (counted, reviewable, sent as events) and, for alert classes, Alert objects.
 * Camera objects mirror the camera definitions and carry their counters.
 */
export class VideoAnalytics {
  private engines: VaEngineDef[] = [];
  private cameras = new Map<string, CameraDef>();
  private last = new Map<string, number>();
  private listeners = new Set<(d: VaDetection) => void>();
  readonly stats = new Map<string, VaEngineStats>();
  /** Most recent detections that passed (newest last). */
  readonly recent: VaDetection[] = [];
  /** Ground height at a site position, when the app knows the terrain (alerts are placed on it). */
  groundAt?: (x: number, z: number) => number;
  private seq = 0;
  private day = new Date().toDateString();

  constructor(private objects: ObjectStore) {}

  load(def: PackageDef) {
    this.engines = (def.vaEngines ?? []).filter((e) => e.enabled);
    const before = new Set(this.cameras.keys());
    this.cameras = new Map((def.cameras ?? []).map((c) => [c.id, c]));
    for (const e of this.engines) if (!this.stats.has(e.id)) this.stats.set(e.id, { total: zero(), byClass: {}, byCamera: {}, since: Date.now() });
    const time = Date.now();
    for (const c of this.cameras.values()) {
      const prev = this.objects.get(c.id)?.props;
      this.objects.upsert(
        'camera',
        c.id,
        {
          name: c.label,
          zone: c.zone,
          profile: c.profileLabel ?? c.profile,
          state: !c.enabled ? 'disabled' : c.stream?.kind === 'rtsp' ? 'needs-agent' : 'online',
          stream: c.stream?.kind ?? 'scene',
          heading: c.heading,
          fov: c.fov,
          range: c.range,
          position: [c.x, (c.mountY ?? this.groundAt?.(c.x, c.z) ?? 0) + c.mastHeight, c.z],
          detectionsToday: prev?.detectionsToday ?? 0,
          alertsToday: prev?.alertsToday ?? 0,
        },
        time,
      );
      before.delete(c.id);
    }
    for (const id of before) this.objects.patch(id, { state: 'disabled' }, time);
  }

  onDetection(fn: (d: VaDetection) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  handle(e: Envelope) {
    for (const eng of this.engines) if (eng.source === e.source && eng.stream === e.type) this.process(eng, e);
  }

  private process(eng: VaEngineDef, e: Envelope) {
    const d = e.data;
    const camera = String(getPath(d, eng.fields.camera) ?? '');
    const cls = String(getPath(d, eng.fields.class) ?? '');
    const conf = Number(getPath(d, eng.fields.confidence));
    const st = this.stats.get(eng.id)!;
    const cc = (st.byCamera[camera] ??= zero());
    const kc = (st.byClass[cls] ??= zero());
    const count = (k: keyof VaCounters) => {
      st.total[k]++;
      cc[k]++;
      kc[k]++;
    };
    count('received');
    const cam = this.cameras.get(camera);
    if (!cam || !cam.enabled) return count('unknownCamera');
    const rule = eng.classes.find((r) => r.class === cls);
    if (!rule) return count('unknownClass');
    if (rule.output === 'ignore') return count('ignored');
    if (!(conf >= thresholdFor(eng, rule, camera))) return count('belowThreshold');
    const box = eng.fields.box ? asBox(getPath(d, eng.fields.box)) : undefined;
    if (box && cam.masks?.some((m) => (!m.classes?.length || m.classes.includes(cls)) && inPolygon(box[0] + box[2] / 2, box[1] + box[3] / 2, m.points))) return count('masked');
    const at = Number(eng.fields.time ? getPath(d, eng.fields.time) : undefined) || e.time || Date.now();
    const track = eng.fields.track ? (getPath(d, eng.fields.track) as string | undefined) : undefined;

    let output: VaDetection['output'] = rule.output;
    if (output === 'alert') {
      const k = `${eng.id}|${camera}|${cls}`;
      const prev = this.last.get(k);
      if (prev !== undefined && at - prev < (rule.cooldownSeconds ?? 0) * 1000) {
        // Still counted and reviewable, but no new alert.
        count('cooldown');
        output = 'record';
      } else this.last.set(k, at);
    }
    const det: VaDetection = { id: `det_${at.toString(36)}_${(++this.seq).toString(36)}`, engine: eng.id, camera, class: cls, label: rule.label, confidence: conf, box, at, track: track ?? undefined, output };
    if (output === 'alert') {
      count('alerts');
      det.alertId = this.openAlert(eng, rule, cam, det, d);
    } else count('records');
    this.countOnCamera(cam, det);
    this.recent.push(det);
    if (this.recent.length > 200) this.recent.splice(0, this.recent.length - 200);
    for (const l of this.listeners) l(det);
  }

  private openAlert(eng: VaEngineDef, rule: VaClassRule, cam: CameraDef, det: VaDetection, data: Record<string, unknown>) {
    const id = `AI-${det.at.toString(36).toUpperCase()}${this.seq % 10}`;
    const pos = Array.isArray(data.position) && data.position.length === 3 ? (data.position as [number, number, number]) : undefined;
    const aim = cameraAim(cam);
    const position = pos ?? [aim.x, this.groundAt?.(aim.x, aim.z) ?? 0, aim.z];
    const about = det.track && this.objects.get(det.track) && this.objects.get(det.track)!.type !== 'camera' ? det.track : undefined;
    this.objects.upsert(
      'alert',
      id,
      {
        kind: `ai:${rule.class}`,
        title: `${rule.label} · ${cam.label}`,
        detail: `${eng.label} on ${cam.id}: ${rule.label.toLowerCase()} (${Math.round(det.confidence * 100)}% confidence).`,
        severity: rule.severity,
        zone: cam.zone,
        position,
        entityId: about ?? null,
        raisedAt: det.at,
        confidence: det.confidence,
        source: `${cam.id} · ${eng.label}`,
        autoClear: false,
        status: 'open',
      },
      det.at,
    );
    return id;
  }

  private countOnCamera(cam: CameraDef, det: VaDetection) {
    const today = new Date().toDateString();
    const reset = today !== this.day;
    if (reset) this.day = today;
    const p = this.objects.get(cam.id)?.props ?? {};
    this.objects.patch(
      cam.id,
      {
        detectionsToday: (reset ? 0 : Number(p.detectionsToday) || 0) + 1,
        alertsToday: (reset ? 0 : Number(p.alertsToday) || 0) + (det.output === 'alert' ? 1 : 0),
        lastClass: det.label,
        lastDetectionAt: det.at,
      },
      det.at,
    );
  }
}
