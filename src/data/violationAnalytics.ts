import { create } from 'zustand';
import { CCTV } from './cctvConfig';
import { pitD, PADS, PORT_SHIFT } from '../scene/terrain/heightfield';
import { telemetry, type AlertEvent } from './mockTelemetryStream';

/**
 * AI visual-analytics violation model: the detection classes the VMS models
 * raise, a seeded 60-day history (SIMULATED — clearly labelled in the UI),
 * and a live bridge that appends real-time detections from the alert stream.
 */

export type ViolationGroup = 'traffic' | 'people' | 'equipment' | 'fire';
export type ViolationTypeId =
  | 'overspeed'
  | 'cycle-time'
  | 'illegal-access'
  | 'left-overtake'
  | 'person-proximity'
  | 'no-ppe'
  | 'machine-proximity'
  | 'overheat'
  | 'smoke'
  | 'fire'
  | 'oil-spill';

export type Zone = 'pit' | 'haul' | 'plant' | 'port';
export type Severity = 'critical' | 'warning' | 'info';

interface Anchor {
  x: number;
  z: number;
  spread: number;
  w: number;
}

export interface ViolationType {
  id: ViolationTypeId;
  label: string;
  short: string;
  group: ViolationGroup;
  severity: Severity;
  perDay: number;
  /** Relative hourly profile (24 values). */
  hourly: (h: number) => number;
  /** Multiplier from day 0 (oldest) to 1 (today): models trends such as a PPE campaign. */
  trend: (t: number) => number;
  anchors: Anchor[];
}

export const GROUPS: { id: ViolationGroup; label: string; color: string }[] = [
  // Categorical slots 1–4 (validated on the dark surface: CVD ΔE ≥ 11.1).
  { id: 'traffic', label: 'Traffic & haulage', color: '#338ced' },
  { id: 'people', label: 'People safety', color: '#e76624' },
  { id: 'equipment', label: 'Equipment', color: '#00a888' },
  { id: 'fire', label: 'Fire & environment', color: '#d28e05' },
];
export const GROUP_COLOR = Object.fromEntries(GROUPS.map((g) => [g.id, g.color])) as Record<ViolationGroup, string>;

const shiftChange = (h: number) => 1 + 1.4 * Math.exp(-((h - 6) ** 2) / 2) + 1.4 * Math.exp(-((h - 18) ** 2) / 2);
const night = (h: number) => (h >= 0 && h < 5 ? 1.6 : 1);
const dayWork = (h: number) => (h >= 7 && h <= 16 ? 1.5 : 0.7);
const afternoonHeat = (h: number) => 0.6 + 1.2 * Math.exp(-((h - 14) ** 2) / 8);

export const VIOLATION_TYPES: ViolationType[] = [
  {
    id: 'overspeed',
    label: 'Overspeed',
    short: 'Overspeed',
    group: 'traffic',
    severity: 'warning',
    perDay: 14,
    hourly: (h) => night(h) * (h >= 17 && h <= 19 ? 1.3 : 1),
    trend: (t) => 0.9 + t * 0.25,
    anchors: [
      { x: -150, z: 4, spread: 22, w: 3 },
      { x: -80, z: 36, spread: 26, w: 2 },
      { x: 0, z: 48, spread: 18, w: 1.2 },
    ],
  },
  {
    id: 'cycle-time',
    label: 'Ritase / cycle-time deviation',
    short: 'Cycle time',
    group: 'traffic',
    severity: 'info',
    perDay: 9,
    hourly: (h) => shiftChange(h),
    trend: () => 1,
    anchors: [
      { x: -318, z: 16, spread: 12, w: 2 },
      { x: 30, z: 12, spread: 10, w: 1.5 },
    ],
  },
  {
    id: 'illegal-access',
    label: 'Illegal vehicle access',
    short: 'Illegal access',
    group: 'traffic',
    severity: 'warning',
    perDay: 3,
    hourly: (h) => dayWork(h),
    trend: (t) => 1.2 - t * 0.3,
    anchors: [
      { x: -28, z: 58, spread: 10, w: 2 },
      { x: 20, z: 42, spread: 12, w: 1 },
      { x: 380 + PORT_SHIFT, z: 60, spread: 14, w: 1 },
    ],
  },
  {
    id: 'left-overtake',
    label: 'Left overtaking on haul road',
    short: 'Left overtake',
    group: 'traffic',
    severity: 'warning',
    perDay: 5,
    hourly: (h) => night(h) * shiftChange(h) * 0.8,
    trend: () => 1,
    anchors: [
      { x: -105, z: 22, spread: 20, w: 2 },
      { x: -45, z: 52, spread: 16, w: 1.5 },
    ],
  },
  {
    id: 'person-proximity',
    label: 'Person too close to heavy equipment',
    short: 'Person near machine',
    group: 'people',
    severity: 'critical',
    perDay: 7,
    hourly: (h) => dayWork(h) * shiftChange(h),
    trend: (t) => 1.1 - t * 0.2,
    anchors: [
      { x: -321, z: 28, spread: 9, w: 2.5 },
      { x: -282, z: -18, spread: 9, w: 1.5 },
      { x: 35, z: 6, spread: 9, w: 1.5 },
      { x: 450 + PORT_SHIFT, z: -8, spread: 10, w: 1 },
    ],
  },
  {
    id: 'no-ppe',
    label: 'PPE non-compliance',
    short: 'No PPE',
    group: 'people',
    severity: 'warning',
    perDay: 11,
    hourly: (h) => dayWork(h) * afternoonHeat(h),
    trend: (t) => 1.35 - t * 0.55, // site PPE campaign is working
    anchors: [
      { x: 30, z: 15, spread: 9, w: 2.5 },
      { x: 118, z: 4, spread: 10, w: 2 },
      { x: 430 + PORT_SHIFT, z: -8, spread: 12, w: 1.2 },
      { x: 88, z: -32, spread: 8, w: 1 },
    ],
  },
  {
    id: 'machine-proximity',
    label: 'Heavy equipment too close',
    short: 'Machine proximity',
    group: 'equipment',
    severity: 'critical',
    perDay: 6,
    hourly: (h) => night(h) * shiftChange(h),
    trend: () => 1,
    anchors: [
      { x: -318, z: 14, spread: 12, w: 2.5 },
      { x: -205, z: 0, spread: 20, w: 1.5 },
      { x: 205, z: -8, spread: 18, w: 1 },
    ],
  },
  {
    id: 'overheat',
    label: 'Overheat',
    short: 'Overheat',
    group: 'equipment',
    severity: 'warning',
    perDay: 4,
    hourly: (h) => afternoonHeat(h) * 1.2,
    trend: (t) => 0.9 + t * 0.2,
    anchors: [
      { x: 62, z: -8, spread: 8, w: 2 },
      { x: 92, z: -8, spread: 14, w: 1.2 },
      { x: -205, z: 0, spread: 24, w: 1.5 },
    ],
  },
  {
    id: 'smoke',
    label: 'Smoke',
    short: 'Smoke',
    group: 'fire',
    severity: 'critical',
    perDay: 2,
    hourly: (h) => afternoonHeat(h),
    trend: (t) => 0.8 + t * 0.4,
    anchors: [
      { x: 205, z: -8, spread: 18, w: 2 },
      { x: 70, z: -58, spread: 14, w: 1.2 },
      { x: 320 + PORT_SHIFT, z: 30, spread: 16, w: 1.5 },
    ],
  },
  {
    id: 'fire',
    label: 'Fire',
    short: 'Fire',
    group: 'fire',
    severity: 'critical',
    perDay: 0.18,
    hourly: (h) => afternoonHeat(h),
    trend: () => 1,
    anchors: [
      { x: 205, z: -8, spread: 14, w: 2 },
      { x: -62, z: 82, spread: 6, w: 0.6 },
    ],
  },
  {
    id: 'oil-spill',
    label: 'Oil spill',
    short: 'Oil spill',
    group: 'fire',
    severity: 'warning',
    perDay: 1.3,
    hourly: (h) => dayWork(h),
    trend: () => 1,
    anchors: [
      { x: -62, z: 82, spread: 9, w: 2 },
      { x: -168, z: 18, spread: 10, w: 1 },
      { x: 450 + PORT_SHIFT, z: -8, spread: 10, w: 1 },
      { x: -282, z: -18, spread: 8, w: 0.8 },
    ],
  },
];
export const TYPE_BY_ID = Object.fromEntries(VIOLATION_TYPES.map((t) => [t.id, t])) as Record<ViolationTypeId, ViolationType>;

export interface ViolationEvent {
  id: string;
  ts: number;
  type: ViolationTypeId;
  zone: Zone;
  cameraId: string;
  x: number;
  z: number;
  confidence: number;
  status: 'verified' | 'false-positive' | 'open';
  ackMinutes: number | null;
  live?: boolean;
}

export function zoneOf(x: number, z: number): Zone {
  if (pitD(x, z) < 1.05) return 'pit';
  if (x < 20) return 'haul';
  if (x < 265) return 'plant';
  // Between the CPP and the port stockyard: the CHR-1 coal haul road.
  const port = PADS[1];
  if (x < port.x - port.rx - 10) return 'haul';
  return 'port';
}

function nearestCamera(x: number, z: number) {
  let best = CCTV[0].id;
  let bd = Infinity;
  for (const c of CCTV) {
    const d = Math.hypot(c.target.x - x, c.target.z - z);
    if (d < bd) {
      bd = d;
      best = c.id;
    }
  }
  return best;
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const HISTORY_DAYS = 60;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Seeded, reproducible history (SIMULATED) ending at the current hour. */
function generateHistory(now: number): ViolationEvent[] {
  const rnd = mulberry32(20261204);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const poisson = (l: number) => {
    let k = 0;
    let p = Math.exp(-l);
    let s = p;
    const u = rnd();
    while (u > s && k < 50) {
      k++;
      p *= l / k;
      s += p;
    }
    return k;
  };
  const out: ViolationEvent[] = [];
  const end = Math.floor(now / HOUR) * HOUR;
  const start = end - HISTORY_DAYS * DAY;
  let seq = 1;
  for (const vt of VIOLATION_TYPES) {
    const norm = Array.from({ length: 24 }, (_, h) => vt.hourly(h)).reduce((a, b) => a + b, 0) / 24;
    const wSum = vt.anchors.reduce((a, b) => a + b.w, 0);
    for (let t = start; t < end; t += HOUR) {
      const age = (t - start) / (end - start);
      const witaHour = new Date(t + 8 * HOUR).getUTCHours();
      const dow = new Date(t + 8 * HOUR).getUTCDay();
      const lambda = (vt.perDay / 24) * (vt.hourly(witaHour) / norm) * vt.trend(age) * (dow === 1 ? 1.15 : 1);
      const n = poisson(lambda);
      for (let i = 0; i < n; i++) {
        let r = rnd() * wSum;
        const a = vt.anchors.find((an) => (r -= an.w) <= 0) ?? vt.anchors[0];
        const x = a.x + gauss() * a.spread * 0.6;
        const z = a.z + gauss() * a.spread * 0.6;
        const ts = t + rnd() * HOUR;
        const fp = rnd() < 0.07;
        const recent = now - ts < 20 * 60_000;
        const baseAck = vt.severity === 'critical' ? 2.2 : vt.severity === 'warning' ? 5 : 11;
        out.push({
          id: `V-${String(seq++).padStart(5, '0')}`,
          ts,
          type: vt.id,
          zone: zoneOf(x, z),
          cameraId: nearestCamera(x, z),
          x,
          z,
          confidence: Math.min(0.99, 0.78 + rnd() * 0.2),
          status: recent ? 'open' : fp ? 'false-positive' : 'verified',
          ackMinutes: recent ? null : +(baseAck * Math.exp(gauss() * 0.55) * (1.15 - age * 0.3)).toFixed(1),
        });
      }
    }
  }
  return out.sort((a, b) => a.ts - b.ts);
}

/** Map live alert kinds from the twin onto violation classes. */
const LIVE_MAP: Partial<Record<AlertEvent['kind'], ViolationTypeId>> = {
  'truck-speeding': 'overspeed',
  ppe: 'no-ppe',
  'exclusion-zone': 'person-proximity',
  'light-vehicle': 'illegal-access',
  'left-overtake': 'left-overtake',
  'machine-proximity': 'machine-proximity',
  overheat: 'overheat',
  'thermal-hotspot': 'overheat',
  smoke: 'smoke',
  fire: 'fire',
  'oil-spill': 'oil-spill',
  'cycle-time': 'cycle-time',
};

interface AnalyticsState {
  events: ViolationEvent[];
  liveCount: number;
}

export const useAnalytics = create<AnalyticsState>(() => ({
  events: generateHistory(Date.now()),
  liveCount: 0,
}));

let liveSeq = 1;
telemetry.subscribe('site/alerts/#', (msg) => {
  const a = msg.payload as AlertEvent;
  const type = LIVE_MAP[a.kind];
  if (!type) return;
  const [x, , z] = a.position;
  const ev: ViolationEvent = {
    id: `L-${String(liveSeq++).padStart(4, '0')}`,
    ts: a.ts,
    type,
    zone: a.zone,
    cameraId: a.source.match(/CAM-\d+/)?.[0] ?? nearestCamera(x, z),
    x,
    z,
    confidence: a.confidence,
    status: 'open',
    ackMinutes: null,
    live: true,
  };
  useAnalytics.setState((s) => ({ events: [...s.events, ev], liveCount: s.liveCount + 1 }));
});

// ───────────────────────── aggregation helpers ─────────────────────────

export type RangeId = '24h' | '7d' | '30d';
export const RANGE_MS: Record<RangeId, number> = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };

export interface Filters {
  range: RangeId;
  zone: Zone | 'all';
  groups: Set<ViolationGroup>;
}

export function filterEvents(events: ViolationEvent[], f: Filters, now: number, offsetPeriods = 0, ignoreRange = false) {
  const span = RANGE_MS[f.range];
  const hi = now - span * offsetPeriods;
  const lo = hi - span;
  return events.filter(
    (e) =>
      (ignoreRange || (e.ts > lo && e.ts <= hi)) &&
      (f.zone === 'all' || e.zone === f.zone) &&
      f.groups.has(TYPE_BY_ID[e.type].group),
  );
}

export { HOUR, DAY };
