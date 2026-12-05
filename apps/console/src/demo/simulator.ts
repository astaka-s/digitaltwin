import * as THREE from 'three';
import { HAUL_LOOP, STATIONS, COAL_LOOP, COAL_STATIONS, LAYOUT, sampleRoute, type RoutePolyline } from '../data/siteLayout';
import { sceneToLatLon } from '../scene/core/geo';
import { heightAt, inPit, PIT } from '../scene/terrain/heightfield';

/**
 * Demo site simulator: stands in for the fleet management system, plant PLCs,
 * thermal cameras and AI video analytics of a real site. It is wrapped as the
 * "simulator" connector (see simulatorConnector.ts), so the platform treats it
 * like any other source; nothing else in the app reads it directly.
 *
 * Internally it behaves like an MQTT/WebSocket telemetry broker. Topics follow
 *   site/<area>/<assetId>/<channel>
 * and subscribers may use MQTT wildcards (`+` single level, `#` multi level).
 *
 * The simulator is stepped from the render loop with a simulation-time delta
 * so pausing / time-scaling the twin also pauses the data feed.
 */

export type Severity = 'critical' | 'warning' | 'info';
export type FaultKind = 'chute-blockage' | 'thermal-hotspot' | 'highwall-movement' | 'truck-speeding' | 'truck-fatigue';

export interface AlertEvent {
  id: string;
  kind:
    | FaultKind
    | 'ppe'
    | 'exclusion-zone'
    | 'light-vehicle'
    | 'spillage'
    | 'left-overtake'
    | 'machine-proximity'
    | 'overheat'
    | 'smoke'
    | 'fire'
    | 'oil-spill'
    | 'cycle-time';
  title: string;
  detail: string;
  severity: Severity;
  zone: 'pit' | 'haul' | 'plant' | 'port';
  position: [number, number, number];
  /** Entity that the beacon tracks (e.g. a moving truck). */
  entityId?: string;
  ts: number;
  confidence: number;
  source: string;
  /**
   * Condition alerts (overspeed, person in swing radius, overheat…) close by
   * themselves once the condition ends; others wait for an operator.
   */
  autoClear?: boolean;
}

/** Published on `site/alert-status/cleared` when a condition alert's condition has ended. */
export interface AlertCleared {
  id: string;
  ts: number;
  /** What ended, e.g. "HT-04 back under the speed limit". */
  note: string;
  /** Seconds the condition was active (simulation time). */
  activeS: number;
}

/** While `active()` holds the alert stays open; when it turns false it auto-clears with `note`. */
interface Watch {
  active: () => boolean;
  note: string;
}

type AlertSpec = Omit<AlertEvent, 'id' | 'ts' | 'autoClear'> & { watch?: Watch };

export interface TelemetryMessage<T = unknown> {
  topic: string;
  ts: number;
  qos: 0 | 1;
  payload: T;
}

type Listener = (msg: TelemetryMessage) => void;

export type TruckPhase = 'to-load' | 'queued' | 'loading' | 'hauling' | 'dumping';

export interface TruckState {
  id: string;
  s: number;
  speed: number; // m/s
  phase: TruckPhase;
  loaded: boolean;
  payload: number; // t
  dwell: number;
  bedTilt: number; // 0..1
  health: number; // %
  fuel: number; // %
  engineTemp: number;
  cycleStart: number;
  lastCycle: number; // s
  cycles: number;
  speedingUntil: number;
  fatigue: number; // 0..1
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  status: 'ok' | 'warn' | 'alarm' | 'idle';
}

export interface Hotspot {
  ang: number;
  rf: number; // 0 = apex, 1 = toe
  temp: number;
  baseTemp: number;
}

export interface StockpileState {
  id: string;
  name: string;
  center: THREE.Vector3;
  radius: number;
  height: number;
  tonnes: number;
  capacity: number;
  hotspots: Hotspot[];
}

export interface BargeState {
  id: string;
  name: string;
  capacity: number;
  tonnes: number;
  draft: number;
  trim: number; // m, +bow down
  active: boolean;
  status: 'loading' | 'waiting' | 'departing';
}



export const TRUCK_COUNT = 14;
const TRUCK_CAPACITY = 91; // t, rigid-frame mine haul truck
const QUEUE_GAP = 16;

/** Contractor coal tippers on CHR-1 (CPP → port). */
export const COAL_TRUCK_COUNT = 36;
const COAL_TRUCK_CAPACITY = 30; // t, 6×4 road tipper
const COAL_QUEUE_GAP = 12;

/** True for any simulated vehicle id (mine haul trucks HT-xx, coal tippers DT-xx). */
export const isTruckId = (id: string | undefined) => !!id && (id.startsWith('HT-') || id.startsWith('DT-'));

interface FleetSpec {
  route: RoutePolyline;
  stations: { load: number; dump: number };
  capacity: number;
  queueGap: number;
  loadRate: number; // t/s while loading
  loadDwell: [number, number];
  dumpDwell: number;
  speedLimit: (t: TruckState) => number;
  onDumped?: (t: TruckState, tonnes: number) => void;
}

function topicMatch(pattern: string, topic: string) {
  const p = pattern.split('/');
  const t = topic.split('/');
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '#') return true;
    if (p[i] !== '+' && p[i] !== t[i]) return false;
  }
  return p.length === t.length;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const jitter = (v: number, pct: number) => v * (1 + (Math.random() - 0.5) * 2 * pct);

let alertSeq = 1000;

export class MockTelemetryStream {
  simTime = 0;
  fleet: TruckState[] = [];
  /** Coal haul fleet on CHR-1. */
  coalFleet: TruckState[] = [];
  stockpiles: StockpileState[] = [];
  barges: BargeState[] = [];

  plant = {
    crusherAmps: 212,
    crusherHealth: 93,
    romFeedTph: 1480,
    cv: { 'CV-01': 1450, 'CV-02': 1010, 'CV-04': 1960 } as Record<string, number>,
    cvHealth: { 'CV-01': 96, 'CV-02': 88, 'CV-04': 91 } as Record<string, number>,
    /** CHR-1 clean coal haulage CPP → port (t/h, contractor tipper fleet). */
    chrTph: 990,
    chuteLevel: 0.22,
    chuteBlocked: false,
    screenVib: 4.6, // mm/s RMS
    dmcDensity: 1.46,
    yieldPct: 71.5,
    thickenerTorque: 34,
    thickenerTurbidity: 62,
    excavatorCycle: [31, 33],
    excavatorHealth: [91, 84],
    sumpLevel: 0.46,
    pumpsRunning: 2,
    radarDisp: 1.8, // mm/day
    radarAlarmUntil: 0,
    shiploaderBoom: 0,
    shiploaderSlew: 0,
  };

  /**
   * Production plan for the day. Stripping ratio (SR) = overburden removed (bcm)
   * ÷ coal mined (t); lower is cheaper. Plan 4.8 bcm/t for this pit block.
   */
  plan = {
    coalTpd: 34_000,
    srBcmPerT: 4.8,
  };

  kpi = {
    tonnesToday: 18_420,
    obToday: 86_760, // bcm
    obRateBcmh: 7_050,
    bargedToday: 9_870,
    hauledToPortToday: 10_240,
    coalLoadsToday: 341,
    fleetAvailability: 92.8,
    msgRate: 0,
  };

  private listeners: { pattern: string; cb: Listener }[] = [];
  private pubAccum = 0;
  private gpsAccum = 0;
  private aiAccum = 0;
  private nextAiAlert = rand(14, 22);
  private msgCount = 0;
  private msgWindow = 0;

  constructor() {
    this.fleet = this.makeFleet('HT', TRUCK_COUNT, this.haulSpec);
    this.coalFleet = this.makeFleet('DT', COAL_TRUCK_COUNT, this.coalSpec);
    this.fleet[9].health = 63; // a truck due for service

    const sp = (id: string, name: string, c: THREE.Vector3, r: number, h: number, cap: number, temps: number[]): StockpileState => ({
      id,
      name,
      center: c.clone().setY(heightAt(c.x, c.z)),
      radius: r,
      height: h,
      capacity: cap,
      tonnes: cap * rand(0.55, 0.8),
      hotspots: temps.map((t, i) => ({
        ang: (i / temps.length) * Math.PI * 2 + rand(-0.4, 0.4),
        rf: rand(0.35, 0.7),
        temp: t,
        baseTemp: t,
      })),
    });
    this.stockpiles = [
      sp('SP-ROM', 'ROM Stockpile', LAYOUT.romStockpile, 27, 13, 60_000, [41, 47, 39]),
      sp('SP-CLN', 'Clean Coal Stockpile', LAYOUT.cleanStockpile, 30, 15, 80_000, [44, 52, 40]),
      sp('SP-NTH', 'North Stockpile', LAYOUT.northStockpile, 34, 12, 90_000, [39, 45, 41]),
      sp('SP-PA', 'Port Stockpile A', LAYOUT.portStockA, 30, 13, 70_000, [38, 49, 42]),
      sp('SP-PB', 'Port Stockpile B', LAYOUT.portStockB, 30, 13, 70_000, [37, 43, 55]),
    ];

    this.barges = [
      { id: 'BG-01', name: 'BG Mahakam 301', capacity: 8000, tonnes: 3650, draft: 0, trim: 0.12, active: true, status: 'loading' },
      { id: 'BG-02', name: 'BG Barito 305', capacity: 8000, tonnes: 0, draft: 0, trim: 0, active: false, status: 'waiting' },
    ];
    this.barges.forEach((b) => (b.draft = this.draftFor(b.tonnes, b.capacity)));
  }

  private makeFleet(prefix: string, n: number, spec: FleetSpec): TruckState[] {
    const out: TruckState[] = [];
    for (let i = 0; i < n; i++) {
      const s = (spec.route.length * i) / n + rand(-6, 6);
      const loaded = this.isLoadedSegment(s, spec);
      const t: TruckState = {
        id: `${prefix}-${String(i + 1).padStart(2, '0')}`,
        s,
        speed: 8,
        phase: loaded ? 'hauling' : 'to-load',
        loaded,
        payload: loaded ? jitter(spec.capacity, 0.04) : 0,
        dwell: 0,
        bedTilt: 0,
        health: Math.round(rand(78, 99)),
        fuel: rand(35, 95),
        engineTemp: rand(84, 92),
        cycleStart: -rand(0, 600),
        lastCycle: prefix === 'HT' ? rand(1500, 1900) / 60 : rand(2600, 3400) / 60,
        cycles: Math.floor(prefix === 'HT' ? rand(6, 11) : rand(4, 7)),
        speedingUntil: 0,
        fatigue: rand(0.05, 0.3),
        pos: new THREE.Vector3(),
        dir: new THREE.Vector3(1, 0, 0),
        status: 'ok',
      };
      sampleRoute(spec.route, s, t.pos, t.dir);
      out.push(t);
    }
    return out;
  }

  private haulSpec: FleetSpec = {
    route: HAUL_LOOP,
    stations: STATIONS,
    capacity: TRUCK_CAPACITY,
    queueGap: QUEUE_GAP,
    loadRate: 13.5,
    loadDwell: [6.5, 8.5],
    dumpDwell: 6,
    speedLimit: (t) => this.speedLimit(t),
  };

  private coalSpec: FleetSpec = {
    route: COAL_LOOP,
    stations: COAL_STATIONS,
    capacity: COAL_TRUCK_CAPACITY,
    queueGap: COAL_QUEUE_GAP,
    loadRate: 5.5,
    loadDwell: [5, 6.5],
    dumpDwell: 5,
    speedLimit: (t) => this.coalSpeedLimit(t),
    onDumped: () => {
      this.kpi.coalLoadsToday++;
    },
  };

  /** CHR-1: 50 km/h on the open road, 20 km/h near the loadout and stockyard. */
  coalSpeedLimit(t: TruckState) {
    const L = COAL_LOOP.length;
    const near = (st: number) => Math.min((((t.s - st) % L) + L) % L, (((st - t.s) % L) + L) % L) < 45;
    return near(COAL_STATIONS.load) || near(COAL_STATIONS.dump) ? 5.6 : 13.9;
  }

  // ───────────────────────── pub/sub ─────────────────────────

  subscribe(pattern: string, cb: Listener) {
    const entry = { pattern, cb };
    this.listeners.push(entry);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== entry);
    };
  }

  private publish<T>(topic: string, payload: T, qos: 0 | 1 = 0) {
    const msg: TelemetryMessage<T> = { topic, ts: Date.now(), qos, payload };
    this.msgCount++;
    for (const l of this.listeners) if (topicMatch(l.pattern, topic)) l.cb(msg as TelemetryMessage);
  }

  // ───────────────────────── simulation ─────────────────────────

  private isLoadedSegment(s: number, spec: FleetSpec) {
    const L = spec.route.length;
    const a = (((s - spec.stations.load) % L) + L) % L;
    const b = (((spec.stations.dump - spec.stations.load) % L) + L) % L;
    return a < b;
  }

  speedLimit(t: TruckState) {
    const base = inPit(t.pos.x, t.pos.z) ? 6.9 : 11.1; // 25 km/h in pit, 40 km/h on HR-1
    const grade = Math.abs(t.dir.y);
    const loadPenalty = t.loaded && t.dir.y > 0.02 ? 0.55 : 1;
    return base * loadPenalty * (1 - Math.min(0.3, grade * 2));
  }

  private draftFor(tonnes: number, cap: number) {
    return 0.9 + (tonnes / cap) * 4.1;
  }

  update(dt: number) {
    if (dt <= 0) return;
    this.simTime += dt;
    this.stepFleet(dt, this.fleet, this.haulSpec);
    this.stepFleet(dt, this.coalFleet, this.coalSpec);
    this.stepProcess(dt);

    this.pubAccum += dt;
    this.gpsAccum += dt;
    this.aiAccum += dt;
    if (this.pubAccum >= 0.5) {
      this.pubAccum = 0;
      this.checkWatches();
      this.publishTelemetry();
    }
    if (this.gpsAccum >= 1) {
      this.gpsAccum = 0;
      for (const t of [...this.fleet, ...this.coalFleet]) {
        const ll = sceneToLatLon(t.pos.x, t.pos.z);
        this.publish(`site/fleet/${t.id}/gps`, {
          lat: +ll.lat.toFixed(7),
          lon: +ll.lon.toFixed(7),
          speedKmh: +(t.speed * 3.6).toFixed(1),
          heading: Math.round(((Math.atan2(t.dir.x, -t.dir.z) * 180) / Math.PI + 360) % 360),
          payload: Math.round(t.payload),
        });
      }
    }
    if (this.aiAccum >= this.nextAiAlert) {
      this.aiAccum = 0;
      this.nextAiAlert = rand(18, 34);
      this.emitRoutineAiAlert();
    }
    this.msgWindow += dt;
    if (this.msgWindow >= 1) {
      this.kpi.msgRate = Math.round(this.msgCount / this.msgWindow);
      this.msgCount = 0;
      this.msgWindow = 0;
    }
  }

  private stepFleet(dt: number, fleet: TruckState[], spec: FleetSpec) {
    const L = spec.route.length;
    const ST = spec.stations;
    const order = [...fleet].sort((a, b) => a.s - b.s);
    for (let i = 0; i < order.length; i++) {
      const t = order[i];
      const ahead = order[(i + 1) % order.length];
      const gap = (((ahead.s - t.s) % L) + L) % L;

      if (t.phase === 'loading' || t.phase === 'dumping') {
        t.dwell -= dt;
        t.speed = 0;
        if (t.phase === 'loading') {
          t.payload = Math.min(spec.capacity * 1.03, t.payload + dt * spec.loadRate);
          if (t.dwell <= 0) {
            t.phase = 'hauling';
            t.loaded = true;
            t.payload = jitter(spec.capacity, 0.04);
          }
        } else {
          const p = 1 - Math.max(0, t.dwell) / spec.dumpDwell;
          t.bedTilt = p < 0.35 ? p / 0.35 : p > 0.75 ? Math.max(0, (1 - p) / 0.25) : 1;
          if (p > 0.35) t.payload = Math.max(0, t.payload - dt * spec.capacity * 0.45);
          if (t.dwell <= 0) {
            spec.onDumped?.(t, t.payload);
            t.phase = 'to-load';
            t.loaded = false;
            t.payload = 0;
            t.bedTilt = 0;
            t.cycles++;
            t.lastCycle = (this.simTime - t.cycleStart) / 60;
            t.cycleStart = this.simTime;
          }
        }
      } else {
        let vt = spec.speedLimit(t);
        if (this.simTime < t.speedingUntil) vt *= 1.75;
        if (gap < spec.queueGap) vt = 0;
        else if (gap < spec.queueGap + 22) vt *= (gap - spec.queueGap) / 22;
        const acc = vt > t.speed ? 1.6 : 4.5;
        t.speed += Math.sign(vt - t.speed) * Math.min(Math.abs(vt - t.speed), acc * dt);
        const prev = t.s;
        let next = t.s + t.speed * dt;
        const crossed = (st: number) => {
          const a = (((prev - st) % L) + L) % L;
          const b = (((next - st) % L) + L) % L;
          return a > L / 2 && b < L / 2;
        };
        if (!t.loaded && crossed(ST.load)) {
          next = ST.load;
          t.phase = 'loading';
          t.dwell = rand(...spec.loadDwell);
          t.speed = 0;
        } else if (t.loaded && crossed(ST.dump)) {
          next = ST.dump;
          t.phase = 'dumping';
          t.dwell = spec.dumpDwell;
          t.speed = 0;
        }
        t.s = ((next % L) + L) % L;
        if (t.phase !== 'loading' && t.phase !== 'dumping') {
          t.phase = t.speed < 0.3 && gap < spec.queueGap + 4 ? 'queued' : t.loaded ? 'hauling' : 'to-load';
        }
      }
      sampleRoute(spec.route, t.s, t.pos, t.dir);
      t.fuel = Math.max(8, t.fuel - dt * (t.loaded ? 0.006 : 0.003));
      t.engineTemp += ((t.loaded ? 96 : 88) + (this.simTime < t.speedingUntil ? 6 : 0) - t.engineTemp) * dt * 0.05;
      const speeding = this.simTime < t.speedingUntil;
      const fatigued = t.fatigue > 0.75;
      t.status = speeding || fatigued ? 'alarm' : t.health < 70 ? 'warn' : t.phase === 'queued' ? 'idle' : 'ok';
      if (t.fatigue > 0.75 && Math.random() < dt * 0.02) t.fatigue = rand(0.1, 0.3);
    }
  }

  private stepProcess(dt: number) {
    const p = this.plant;
    const k = Math.min(1, dt * 0.8);
    const blocked = p.chuteBlocked;
    p.romFeedTph += (jitter(1480, 0.05) - p.romFeedTph) * k * 0.3;
    // Overburden fleet (EX-02 + OB contractor diggers) drifts around the plan
    // ratio so the live SR moves slightly above and below 4.8 bcm/t.
    const obTarget = 1480 * (this.plan.srBcmPerT + Math.sin(this.simTime * 0.021) * 0.35 + Math.sin(this.simTime * 0.007 + 1) * 0.2);
    this.kpi.obRateBcmh += (jitter(obTarget, 0.03) - this.kpi.obRateBcmh) * k * 0.3;
    this.kpi.tonnesToday += (p.romFeedTph / 3600) * dt;
    this.kpi.obToday += (this.kpi.obRateBcmh / 3600) * dt;
    p.crusherAmps += ((blocked ? 248 : 208) + Math.sin(this.simTime * 0.7) * 9 - p.crusherAmps) * k;
    p.cv['CV-01'] += ((blocked ? 620 : p.romFeedTph * 0.98) - p.cv['CV-01']) * k;
    p.cv['CV-02'] += ((blocked ? 0 : p.cv['CV-01'] * (p.yieldPct / 100)) - p.cv['CV-02']) * k * 1.4;
    // CHR-1 haulage keeps pace with clean coal output (stockpile buffers the difference).
    p.chrTph += (jitter(Math.max(820, p.cv['CV-02'] * 0.97), 0.03) - p.chrTph) * k * 0.2;
    this.kpi.hauledToPortToday += (p.chrTph / 3600) * dt;
    const sl = this.barges.find((b) => b.active);
    p.cv['CV-04'] += ((sl && sl.status === 'loading' ? jitter(1980, 0.03) : 0) - p.cv['CV-04']) * k;
    p.chuteLevel += ((blocked ? 0.97 : 0.2 + Math.sin(this.simTime * 0.4) * 0.05) - p.chuteLevel) * dt * (blocked ? 0.35 : 0.5);
    p.screenVib = jitter(blocked ? 3.1 : 4.6, 0.03);
    p.dmcDensity = 1.46 + Math.sin(this.simTime * 0.13) * 0.012;
    p.yieldPct = 71.5 + Math.sin(this.simTime * 0.05) * 1.2;
    p.thickenerTorque = 34 + Math.sin(this.simTime * 0.09) * 3;
    p.excavatorCycle = [31 + Math.sin(this.simTime * 0.2) * 2, 33 + Math.cos(this.simTime * 0.17) * 2];
    p.sumpLevel = Math.min(0.92, Math.max(0.22, p.sumpLevel + (Math.sin(this.simTime * 0.03) * 0.002 - 0.0004) * dt * 10));
    const radarAlarm = this.simTime < p.radarAlarmUntil;
    p.radarDisp += ((radarAlarm ? 14.5 : 1.8) - p.radarDisp) * dt * (radarAlarm ? 0.4 : 0.1);
    p.shiploaderBoom = Math.sin(this.simTime * 0.11) * 0.5 + 0.5;

    // Stockpile thermals relax back toward their baseline unless an alarm pins them.
    for (const s of this.stockpiles) {
      for (const h of s.hotspots) {
        h.temp += (h.baseTemp + Math.sin(this.simTime * 0.05 + h.ang) * 1.5 - h.temp) * dt * 0.08;
      }
    }

    // Barge loading.
    for (const b of this.barges) {
      if (b.active && b.status === 'loading') {
        const add = (p.cv['CV-04'] / 3600) * dt;
        b.tonnes = Math.min(b.capacity, b.tonnes + add);
        this.kpi.bargedToday += add;
        b.trim += (Math.sin(this.simTime * 0.08) * 0.35 - b.trim) * dt * 0.2;
        if (b.tonnes >= b.capacity) {
          b.status = 'departing';
          b.active = false;
          const other = this.barges.find((o) => o !== b)!;
          other.active = true;
          other.status = 'loading';
          other.tonnes = 0;
          setTimeout(() => {
            b.tonnes = 0;
            b.status = 'waiting';
          }, 12_000);
        }
      }
      b.draft += (this.draftFor(b.tonnes, b.capacity) - b.draft) * Math.min(1, dt);
    }
  }

  private publishTelemetry() {
    const p = this.plant;
    this.publish('site/plant/CR-01/amps', { value: +p.crusherAmps.toFixed(1) });
    for (const id of Object.keys(p.cv)) this.publish(`site/plant/${id}/tph`, { value: Math.round(p.cv[id]) });
    for (const s of this.stockpiles) {
      this.publish(`site/stockpile/${s.id}/thermal`, { maxC: +Math.max(...s.hotspots.map((h) => h.temp)).toFixed(1) });
    }
    for (const b of this.barges) {
      this.publish(`site/port/${b.id}/loading`, { tonnes: Math.round(b.tonnes), pct: +((b.tonnes / b.capacity) * 100).toFixed(1), draft: +b.draft.toFixed(2) });
    }
    this.publish('site/pit/RAD-01/displacement', { mmPerDay: +p.radarDisp.toFixed(2) });
    this.publish('site/kpi/summary', this.kpiSnapshot(), 1);
  }

  kpiSnapshot() {
    const active = this.fleet.filter((t) => t.phase !== 'queued').length;
    const activeBarge = this.barges.find((b) => b.active) ?? this.barges[0];
    return {
      tonnesToday: Math.round(this.kpi.tonnesToday),
      obToday: Math.round(this.kpi.obToday),
      obRateBcmh: Math.round(this.kpi.obRateBcmh),
      srToday: +(this.kpi.obToday / Math.max(1, this.kpi.tonnesToday)).toFixed(2),
      srLive: +(this.kpi.obRateBcmh / Math.max(1, this.plant.romFeedTph)).toFixed(2),
      srPlan: this.plan.srBcmPerT,
      coalPlanPct: +((this.kpi.tonnesToday / this.plan.coalTpd) * 100).toFixed(1),
      materialMovedBcm: Math.round(this.kpi.obToday + this.kpi.tonnesToday / 1.3),
      romTph: Math.round(this.plant.romFeedTph),
      plantFeedTph: Math.round(this.plant.cv['CV-01']),
      cleanTph: Math.round(this.plant.cv['CV-02']),
      yieldPct: +this.plant.yieldPct.toFixed(1),
      bargedToday: Math.round(this.kpi.bargedToday),
      bargeId: activeBarge.id,
      bargePct: +((activeBarge.tonnes / activeBarge.capacity) * 100).toFixed(1),
      fleetActive: active,
      fleetTotal: this.fleet.length,
      coalActive: this.coalFleet.filter((t) => t.phase !== 'queued').length,
      coalTotal: this.coalFleet.length,
      chrTph: Math.round(this.plant.chrTph),
      hauledToPortToday: Math.round(this.kpi.hauledToPortToday),
      fleetAvailability: this.kpi.fleetAvailability,
      crusherAmps: Math.round(this.plant.crusherAmps),
      maxStockpileC: +Math.max(...this.stockpiles.flatMap((s) => s.hotspots.map((h) => h.temp))).toFixed(1),
      msgRate: this.kpi.msgRate,
      simTime: this.simTime,
    };
  }

  // ───────────────────────── alerts ─────────────────────────

  private watches = new Map<string, Watch & { kind: string; entityId?: string; t0: number }>();

  private emit({ watch, ...a }: AlertSpec) {
    // A condition that is already open is not raised twice.
    if (watch) for (const w of this.watches.values()) if (w.kind === a.kind && w.entityId === a.entityId) return null;
    const ev: AlertEvent = { ...a, id: `EVT-${++alertSeq}`, ts: Date.now(), autoClear: !!watch };
    if (watch) this.watches.set(ev.id, { ...watch, kind: a.kind, entityId: a.entityId, t0: this.simTime });
    this.publish(`site/alerts/${a.zone}/${a.kind}`, ev, 1);
    return ev;
  }

  /** Close condition alerts whose condition has ended. */
  private checkWatches() {
    for (const [id, w] of this.watches) {
      if (w.active()) continue;
      this.watches.delete(id);
      const c: AlertCleared = { id, ts: Date.now(), note: w.note, activeS: Math.round(this.simTime - w.t0) };
      this.publish('site/alert-status/cleared', c, 1);
    }
  }

  /** Simulated condition that lasts `s` seconds of simulation time. */
  private lasts(s: number) {
    const end = this.simTime + s;
    return () => this.simTime < end;
  }

  hotspotWorld(sp: StockpileState, h: Hotspot) {
    const r = sp.radius * h.rf;
    return new THREE.Vector3(sp.center.x + Math.cos(h.ang) * r, sp.center.y + sp.height * (1 - h.rf), sp.center.z + Math.sin(h.ang) * r);
  }

  /** Tippers within ~1 km of a hauling-road checkpoint at fraction `at` of the route. */
  checkpointNear(at: number) {
    const L = COAL_LOOP.length;
    return this.coalFleet.filter((t) => {
      const u = ((((t.s - COAL_STATIONS.load) % L) + L) % L) / L;
      return Math.abs(u - at / 2) < 0.08 || Math.abs(u - (1 - at / 2)) < 0.08;
    }).length;
  }

  triggerFault(kind: FaultKind) {
    switch (kind) {
      case 'chute-blockage': {
        this.plant.chuteBlocked = true;
        setTimeout(() => (this.plant.chuteBlocked = false), 45_000);
        return this.emit({
          kind,
          title: 'Chute Blockage at Conveyor CV-02',
          detail: 'Transfer chute fill 96% · belt TPH 0 · crusher load rising. Plant interlock armed.',
          severity: 'critical',
          zone: 'plant',
          position: [LAYOUT.chuteCV02.x, LAYOUT.chuteCV02.y + 2, LAYOUT.chuteCV02.z],
          entityId: 'CV-02',
          confidence: 0.97,
          source: 'CAM-06 · Chute Blockage Monitor',
          watch: { active: () => this.plant.chuteBlocked, note: 'Chute flowing again · CV-02 belt load restored' },
        });
      }
      case 'thermal-hotspot': {
        const sp = this.stockpiles[1];
        const h = sp.hotspots.reduce((a, b) => (b.temp > a.temp ? b : a));
        h.temp = 72.4;
        h.baseTemp = 71;
        setTimeout(() => (h.baseTemp = 46), 60_000);
        const w = this.hotspotWorld(sp, h);
        return this.emit({
          kind,
          title: 'Stockpile Thermal Hotspot (>65°C)',
          detail: `${sp.name}: 72.4°C at sector ${Math.round(((h.ang * 180) / Math.PI + 360) % 360)}°. Spontaneous-combustion risk — dispatch dozer to compact & reclaim.`,
          severity: 'critical',
          zone: 'plant',
          position: [w.x, w.y, w.z],
          entityId: sp.id,
          confidence: 0.94,
          source: 'CAM-07 · Radiometric IR',
          watch: { active: () => h.temp > 65, note: 'Hotspot cooled below 65°C' },
        });
      }
      case 'highwall-movement': {
        this.plant.radarAlarmUntil = this.simTime + 60;
        const w = LAYOUT.wall;
        const x = w.crest.x + w.inward.x * PIT.pitch * 3;
        const z = w.crest.z + w.inward.z * PIT.pitch * 3;
        return this.emit({
          kind,
          title: 'Highwall Slope Movement',
          detail: 'SSR radar: south highwall bench 3 displacement accelerating to 14.5 mm/day. Evacuate the coal floor below.',
          severity: 'critical',
          zone: 'pit',
          position: [x, heightAt(x, z) + 2, z],
          entityId: 'HW-NORTH',
          confidence: 0.91,
          source: 'RAD-01 · Slope Stability Radar',
          watch: {
            active: () => this.simTime < this.plant.radarAlarmUntil || this.plant.radarDisp > 6,
            note: 'Displacement rate back below 6 mm/day',
          },
        });
      }
      case 'truck-speeding':
      case 'truck-fatigue': {
        const candidates = this.fleet.filter((t) => t.phase === 'hauling' || t.phase === 'to-load');
        const t = candidates[Math.floor(Math.random() * candidates.length)] ?? this.fleet[0];
        if (kind === 'truck-speeding') t.speedingUntil = this.simTime + 18;
        else t.fatigue = 0.92;
        return this.emit({
          kind,
          title: kind === 'truck-speeding' ? `Truck Speeding · ${t.id}` : `Driver Fatigue Alert · ${t.id}`,
          detail:
            kind === 'truck-speeding'
              ? `${t.id} at ${(this.speedLimit(t) * 1.75 * 3.6).toFixed(0)} km/h in a ${(this.speedLimit(t) * 3.6).toFixed(0)} km/h zone. Haul road HR-1.`
              : `In-cab DSS: eyes closed 2.4 s, head-nod ×3 in 60 s. Operator ${t.id} instructed to pull over.`,
          severity: kind === 'truck-speeding' ? 'warning' : 'critical',
          zone: inPit(t.pos.x, t.pos.z) ? 'pit' : 'haul',
          position: [t.pos.x, t.pos.y + 8, t.pos.z],
          entityId: t.id,
          confidence: kind === 'truck-speeding' ? 0.99 : 0.88,
          source: kind === 'truck-speeding' ? 'GPS geofence + CAM-03' : 'In-cab DSS camera',
          watch:
            kind === 'truck-speeding'
              ? { active: () => this.simTime < t.speedingUntil, note: `${t.id} back under the speed limit` }
              : { active: () => t.fatigue > 0.5, note: `${t.id} driver alertness back to normal (DSS)` },
        });
      }
    }
  }

  private emitRoutineAiAlert() {
    const options: (() => AlertSpec)[] = [
      () => ({
        kind: 'ppe',
        title: 'PPE Violation · No Hard Hat',
        detail: 'Person near ROM hopper walkway detected without helmet.',
        severity: 'warning',
        zone: 'plant',
        position: [LAYOUT.hopper.x - 6, heightAt(LAYOUT.hopper.x - 6, LAYOUT.hopper.z + 8) + 2, LAYOUT.hopper.z + 8],
        confidence: +rand(0.82, 0.95).toFixed(2),
        source: 'CAM-05 · PPE Check',
        entityId: 'WK-PPE',
        watch: { active: this.lasts(rand(20, 50)), note: 'Person left the walkway or helmet now detected' },
      }),
      () => ({
        kind: 'exclusion-zone',
        title: 'Person in Excavator Swing Radius',
        detail: 'Ground worker inside EX-01 exclusion radius (15 m).',
        severity: 'warning',
        zone: 'pit',
        position: [LAYOUT.loadFace.x - 12, heightAt(LAYOUT.loadFace.x - 12, LAYOUT.loadFace.z + 6) + 2, LAYOUT.loadFace.z + 6],
        entityId: 'EX-01',
        confidence: +rand(0.8, 0.93).toFixed(2),
        source: 'CAM-01 · Exclusion Zone',
        watch: { active: this.lasts(rand(15, 40)), note: 'Worker left the EX-01 swing radius' },
      }),
      () => ({
        kind: 'light-vehicle',
        title: 'Light Vehicle on Haul Road',
        detail: 'LV without flag/beacon entering HR-1 at weighbridge.',
        severity: 'info',
        zone: 'haul',
        position: [LAYOUT.weighbridge.x, heightAt(LAYOUT.weighbridge.x, LAYOUT.weighbridge.z) + 3, LAYOUT.weighbridge.z],
        confidence: +rand(0.86, 0.97).toFixed(2),
        source: 'CAM-04 · Object Detection',
        watch: { active: this.lasts(rand(20, 45)), note: 'Light vehicle cleared HR-1' },
      }),
      () => ({
        kind: 'spillage',
        title: 'Coal Spillage at Barge Hatch',
        detail: 'Spill over barge coaming during trimming pass.',
        severity: 'info',
        zone: 'port',
        position: [LAYOUT.bargeA.x, LAYOUT.bargeA.y + 4, LAYOUT.bargeA.z],
        entityId: 'BG-01',
        confidence: +rand(0.78, 0.9).toFixed(2),
        source: 'CAM-08 · Spillage',
      }),
    ];
    const hauler = () => {
      const c = this.fleet.filter((t) => t.phase === 'hauling' || t.phase === 'to-load');
      return c[Math.floor(Math.random() * c.length)] ?? this.fleet[0];
    };
    const sp = (id: string) => this.stockpiles.find((s) => s.id === id)!;
    const extra: [number, () => AlertSpec][] = [
      [
        3,
        () => {
          const t = hauler();
          return {
            kind: 'left-overtake',
            title: `Left Overtaking · ${t.id}`,
            detail: `${t.id} overtook on the left on HR-1. Overtaking on the left is prohibited.`,
            severity: 'warning',
            zone: inPit(t.pos.x, t.pos.z) ? 'pit' : 'haul',
            position: [t.pos.x, t.pos.y + 2, t.pos.z],
            entityId: t.id,
            confidence: +rand(0.84, 0.95).toFixed(2),
            source: 'CAM-03 · Lane Discipline',
          };
        },
      ],
      [
        3,
        () => ({
          kind: 'machine-proximity',
          title: 'Heavy Equipment Too Close',
          detail: 'EX-01 bucket swing within 6 m of a queued haul truck (min. 10 m).',
          severity: 'critical',
          zone: 'pit',
          position: [LAYOUT.loadFace.x - 4, heightAt(LAYOUT.loadFace.x - 4, LAYOUT.loadFace.z + 18) + 2, LAYOUT.loadFace.z + 18],
          entityId: 'EX-01',
          confidence: +rand(0.82, 0.94).toFixed(2),
          source: 'CAM-01 · Machine Proximity',
          watch: { active: this.lasts(rand(8, 20)), note: 'Separation back above 10 m' },
        }),
      ],
      [
        2,
        () => ({
          kind: 'overheat',
          title: 'Overheat · CR-01 Drive',
          detail: 'Crusher gearbox surface 96°C on IR (limit 85°C).',
          severity: 'warning',
          zone: 'plant',
          position: [LAYOUT.crusher.x, heightAt(LAYOUT.crusher.x, LAYOUT.crusher.z) + 8, LAYOUT.crusher.z],
          entityId: 'CR-01',
          confidence: +rand(0.86, 0.97).toFixed(2),
          source: 'CAM-05 · Thermal',
          watch: { active: this.lasts(rand(45, 90)), note: 'Gearbox surface back below 85°C' },
        }),
      ],
      [
        1.5,
        () => {
          const s = sp('SP-ROM');
          return {
            kind: 'smoke',
            title: 'Smoke Detected · ROM Stockpile',
            detail: 'Light smoke plume rising from the ROM stockpile toe.',
            severity: 'critical',
            zone: 'plant',
            position: [s.center.x, s.center.y + 6, s.center.z],
            entityId: s.id,
            confidence: +rand(0.8, 0.93).toFixed(2),
            source: 'CAM-05 · Smoke & Fire',
          };
        },
      ],
      [
        0.4,
        () => {
          const s = sp('SP-PB');
          return {
            kind: 'fire',
            title: 'Fire Detected · Port Stockpile B',
            detail: 'Open flame on the stockpile face. Water cannon and dozer dispatched.',
            severity: 'critical',
            zone: 'port',
            position: [s.center.x, s.center.y + 6, s.center.z],
            entityId: s.id,
            confidence: +rand(0.88, 0.97).toFixed(2),
            source: 'CAM-08 · Smoke & Fire',
          };
        },
      ],
      [
        1.5,
        () => ({
          kind: 'oil-spill',
          title: 'Oil Spill · Fuel Bay',
          detail: 'Hydrocarbon sheen beside dispenser 2. Spill kit required.',
          severity: 'warning',
          zone: 'haul',
          position: [LAYOUT.fuelBay.x, heightAt(LAYOUT.fuelBay.x, LAYOUT.fuelBay.z) + 2, LAYOUT.fuelBay.z],
          entityId: 'FB-01',
          confidence: +rand(0.8, 0.92).toFixed(2),
          source: 'CAM-04 · Spill Detection',
        }),
      ],
      [
        2,
        () => {
          const t = hauler();
          return {
            kind: 'cycle-time',
            title: `Cycle Time Deviation · ${t.id}`,
            detail: `${t.id} cycle ${(t.lastCycle * 1.3).toFixed(1)} min vs 29 min target. Ritase behind plan.`,
            severity: 'info',
            zone: inPit(t.pos.x, t.pos.z) ? 'pit' : 'haul',
            position: [t.pos.x, t.pos.y + 2, t.pos.z],
            entityId: t.id,
            confidence: 0.99,
            source: 'Fleet dispatch + CAM-01',
            watch: { active: ((c) => () => t.cycles === c)(t.cycles), note: `${t.id} completed its next cycle` },
          };
        },
      ],
    ];
    // Base routine options weight 2 each; extras by their own weight.
    const pool: [number, () => AlertSpec][] = [...options.map((o) => [2, o] as [number, typeof o]), ...extra];
    let r = Math.random() * pool.reduce((a, [w]) => a + w, 0);
    const pick = pool.find(([w]) => (r -= w) <= 0) ?? pool[0];
    this.emit(pick[1]());
  }
}
