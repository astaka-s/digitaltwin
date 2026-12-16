import { create } from 'zustand';
import { CCTV } from './cctvConfig';
import { inPit } from '../scene/terrain/heightfield';
import { CHECKPOINTS, CPP_PAD, LAYOUT, PORT_PAD } from './siteLayout';

// Named spots the detection hotspots cluster around (scene metres).
const pl = (x: number, z: number) => ({ x: LAYOUT.plantOrigin.x + x, z: LAYOUT.plantOrigin.z + z });
const LF = LAYOUT.loadFace;
const at = (p: { x: number; z: number }, dx = 0, dz = 0) => ({ x: p.x + dx, z: p.z + dz });
const ramp = (t: number) => ({ x: LAYOUT.rampTop.x + (LAYOUT.rampFoot.x - LAYOUT.rampTop.x) * t, z: LAYOUT.rampTop.z + (LAYOUT.rampFoot.z - LAYOUT.rampTop.z) * t });
const MT = CHECKPOINTS[0].pos;
const TK = CHECKPOINTS[1].pos;
import { alertFromObject } from '../twin/views';
import { twin } from '../twin/platform';
import { useTwinStore } from '../store/useTwinStore';

/**
 * AI visual-analytics violation model: the detection classes the VMS models
 * raise, a seeded 60-day history (SIMULATED — clearly labelled in the UI),
 * and a live bridge that appends real-time detections from the alert stream.
 */

export type ViolationGroup = 'traffic' | 'people' | 'equipment' | 'fire';
export type ViolationTypeId =
  'overspeed' | 'cycle-time' | 'illegal-access' | 'left-overtake' | 'person-proximity' | 'no-ppe' | 'machine-proximity' | 'overheat' | 'smoke' | 'fire' | 'oil-spill';

/** An area's id (the industry vocabulary names it). */
export type Zone = string;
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
      { ...ramp(0.35), spread: 22, w: 3 },
      { ...pl(-80, 36), spread: 26, w: 2 },
      { ...pl(0, 48), spread: 18, w: 1.2 },
      { ...at(MT, 0, 60), spread: 60, w: 1.6 },
      { ...at(TK, 0, 120), spread: 80, w: 1.2 },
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
      { ...at(LF, 6, 2), spread: 12, w: 2 },
      { ...pl(30, 12), spread: 10, w: 1.5 },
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
      { ...pl(-28, 58), spread: 10, w: 2 },
      { ...pl(20, 42), spread: 12, w: 1 },
      { ...at(LAYOUT.transferTower, -10, -12), spread: 14, w: 1 },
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
      { ...ramp(0.1), spread: 20, w: 2 },
      { ...pl(-45, 52), spread: 16, w: 1.5 },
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
      { ...at(LF, -2, 14), spread: 9, w: 2.5 },
      { ...at(LF, -75, -35), spread: 9, w: 1.5 },
      { ...pl(35, 6), spread: 9, w: 1.5 },
      { ...at(LAYOUT.shiploader), spread: 10, w: 1 },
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
      { ...pl(30, 15), spread: 9, w: 2.5 },
      { ...pl(118, 4), spread: 10, w: 2 },
      { ...at(LAYOUT.shiploader, -12, 0), spread: 12, w: 1.2 },
      { ...pl(88, -32), spread: 8, w: 1 },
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
      { ...at(LF, 6, 0), spread: 12, w: 2.5 },
      { ...ramp(0.7), spread: 20, w: 1.5 },
      { ...pl(205, -8), spread: 18, w: 1 },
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
      { ...pl(62, -8), spread: 8, w: 2 },
      { ...pl(92, -8), spread: 14, w: 1.2 },
      { ...ramp(0.7), spread: 24, w: 1.5 },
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
      { ...pl(205, -8), spread: 18, w: 2 },
      { ...pl(70, -58), spread: 14, w: 1.2 },
      { ...at(LAYOUT.portStockB), spread: 16, w: 1.5 },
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
      { ...pl(205, -8), spread: 14, w: 2 },
      { ...pl(-62, 82), spread: 6, w: 0.6 },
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
      { ...pl(-62, 82), spread: 9, w: 2 },
      { ...ramp(0.55), spread: 10, w: 1 },
      { ...at(LAYOUT.shiploader), spread: 10, w: 1 },
      { ...at(LF, -75, -35), spread: 8, w: 0.8 },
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
  /** Live events: the alert they came from and how it was closed. */
  alertId?: string;
  closedBy?: 'operator' | 'auto';
  closedAt?: number;
  closeNote?: string;
}

export function zoneOf(x: number, z: number): Zone {
  if (inPit(x, z)) return 'pit';
  // Port: the stockyard and everything seaward of it.
  if (z > PORT_PAD.z - PORT_PAD.rz - 40) return 'port';
  // CPP pad (from the ROM hopper east); HR-1 and CHR-1 elsewhere count as haul.
  if (Math.hypot((x - CPP_PAD.x) / CPP_PAD.rx, (z - CPP_PAD.z) / CPP_PAD.rz) < 1.1 && x > LAYOUT.hopper.x - 8) return 'plant';
  return 'haul';
}

function nearestCamera(x: number, z: number) {
  let best = CCTV[0]?.id ?? "CAM-01";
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
const LIVE_MAP: Partial<Record<string, ViolationTypeId>> = {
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
// Live detections: every new Alert object whose kind is a detection class.
twin.objects.subscribe((c) => {
  for (const id of c.created) {
    const o = twin.get(id);
    if (o?.type === 'alert') addLive(alertFromObject(o));
  }
});

function addLive(a: ReturnType<typeof alertFromObject>) {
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
    alertId: a.id,
  };
  useAnalytics.setState((s) => ({ events: [...s.events, ev], liveCount: s.liveCount + 1 }));
}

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
  return events.filter((e) => (ignoreRange || (e.ts > lo && e.ts <= hi)) && (f.zone === 'all' || e.zone === f.zone) && f.groups.has(TYPE_BY_ID[e.type].group));
}

export { HOUR, DAY };

// Closing a live alert (operator acknowledge, or its condition ending) closes its
// logged event too. The event stays in the history with how and when it closed.
// Auto-cleared events do not count toward time-to-acknowledge.
useTwinStore.subscribe((s, prev) => {
  if (s.alerts === prev.alerts) return;
  const closed = new Map(s.alerts.filter((a) => a.acknowledged).map((a) => [a.id, a]));
  if (!closed.size) return;
  const { events } = useAnalytics.getState();
  let changed = false;
  const next = events.map((e) => {
    const a = e.live && e.status === 'open' && e.alertId ? closed.get(e.alertId) : undefined;
    if (!a) return e;
    changed = true;
    return {
      ...e,
      status: 'verified' as const,
      closedBy: a.closedBy,
      closedAt: a.closedAt,
      closeNote: a.closeNote,
      ackMinutes: a.closedBy === 'operator' && a.closedAt ? +((a.closedAt - e.ts) / 60000).toFixed(1) : null,
    };
  });
  if (changed) useAnalytics.setState({ events: next });
});
