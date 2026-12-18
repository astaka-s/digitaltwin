import * as THREE from 'three';
import type { ObjectRecord } from '@platform/contracts';
import { twin } from './platform';
import { heightAt } from '../scene/terrain/heightfield';
import { Glide } from './glide';

/**
 * What the 3D scene animates from, read from platform objects every frame.
 * Views keep their identity (the scene holds references), and only the fields
 * the scene draws are copied. The scene never reads a source directly, so a
 * real fleet system or PLC gateway drives the same visuals as the demo.
 */

export type VehiclePhase = 'to-load' | 'queued' | 'loading' | 'hauling' | 'dumping';

export interface VehicleView {
  id: string;
  type: string;
  /** Distance along the route (m), when the source knows it. */
  s: number;
  speed: number;
  phase: VehiclePhase;
  loaded: boolean;
  payload: number;
  bedTilt: number;
  health: number;
  fuel: number;
  engineTemp: number;
  lastCycle: number;
  cycles: number;
  fatigue: number;
  overspeed: boolean;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  status: 'ok' | 'warn' | 'alarm' | 'idle';
}

export interface HotspotView {
  ang: number;
  rf: number;
  temp: number;
}

export interface StockpileView {
  id: string;
  name: string;
  center: THREE.Vector3;
  radius: number;
  height: number;
  tonnes: number;
  capacity: number;
  hotspots: HotspotView[];
}

/**
 * How large a pile is drawn, as a share of its full size (radius and height
 * are the pile at capacity). A cone's volume grows with the cube of its size,
 * so the size follows the cube root of how full it is; an almost-empty pile
 * keeps a small heap so it stays visible and clickable.
 */
export function pileScale(sp: Pick<StockpileView, 'tonnes' | 'capacity'>) {
  const fill = sp.capacity > 0 && Number.isFinite(sp.tonnes) ? sp.tonnes / sp.capacity : 1;
  return Math.max(0.2, Math.cbrt(Math.min(1, Math.max(0, fill))));
}

export interface BargeView {
  id: string;
  name: string;
  capacity: number;
  tonnes: number;
  draft: number;
  trim: number;
  active: boolean;
  status: 'loading' | 'waiting' | 'departing';
}

export interface PlantView {
  crusherAmps: number;
  cv: Record<string, number>;
  chuteLevel: number;
  chuteBlocked: boolean;
  screenVib: number;
  excavatorHealth: number[];
  sumpLevel: number;
  radarDisp: number;
  shiploaderBoom: number;
}

const num = (o: ObjectRecord | undefined, k: string, d = 0) => (o && typeof o.props[k] === 'number' ? (o.props[k] as number) : d);
const vec = (v: unknown, out: THREE.Vector3) => (Array.isArray(v) && v.length === 3 ? out.set(v[0], v[1], v[2]) : out);

export class SceneData {
  fleet: VehicleView[] = [];
  coalFleet: VehicleView[] = [];
  stockpiles: StockpileView[] = [];
  barges: BargeView[] = [];
  plant: PlantView = { crusherAmps: 0, cv: {}, chuteLevel: 0, chuteBlocked: false, screenVib: 0, excavatorHealth: [100, 100], sumpLevel: 0, radarDisp: 0, shiploaderBoom: 0 };
  private byId = new Map<string, VehicleView | StockpileView | BargeView>();
  /** Vehicles whose position comes in steps (GPS trackers) glide between fixes. */
  private glide = new Glide();
  private fix = new THREE.Vector3();

  constructor() {
    this.sync();
  }

  /** Runtime clock (s): advances with the simulation, stops when paused. */
  get simTime() {
    return twin.time;
  }

  get kpi() {
    return twin.get('SITE')?.props ?? {};
  }

  /** Copy the latest object state into the views. Call once per frame after the platform ticks. */
  sync() {
    this.syncVehicles('haul-truck', this.fleet);
    this.syncVehicles('coal-tipper', this.coalFleet);

    for (const o of twin.list('stockpile')) {
      let v = this.byId.get(o.id) as StockpileView | undefined;
      if (!v) {
        v = { id: o.id, name: '', center: new THREE.Vector3(), radius: 0, height: 0, tonnes: 0, capacity: 1, hotspots: [] };
        this.byId.set(o.id, v);
        this.stockpiles.push(v);
      }
      v.name = String(o.props.name ?? o.id);
      vec(o.props.position, v.center);
      v.radius = num(o, 'radius');
      v.height = num(o, 'height');
      v.tonnes = num(o, 'tonnes');
      v.capacity = num(o, 'capacity', 1);
      const hs = Array.isArray(o.props.hotspots) ? (o.props.hotspots as HotspotView[]) : [];
      // Keep hotspot objects stable (the scene caches per-hotspot visuals).
      hs.forEach((h, i) => {
        const cur = v!.hotspots[i];
        if (cur) Object.assign(cur, h);
        else v!.hotspots.push({ ...h });
      });
      v.hotspots.length = hs.length;
    }

    for (const o of twin.list('barge')) {
      let v = this.byId.get(o.id) as BargeView | undefined;
      if (!v) {
        v = { id: o.id, name: '', capacity: 1, tonnes: 0, draft: 0, trim: 0, active: false, status: 'waiting' };
        this.byId.set(o.id, v);
        this.barges.push(v);
      }
      v.name = String(o.props.name ?? o.id);
      v.capacity = num(o, 'capacity', 1);
      v.tonnes = num(o, 'tonnes');
      v.draft = num(o, 'draft');
      v.trim = num(o, 'trim');
      v.active = !!o.props.active;
      v.status = (o.props.state as BargeView['status']) ?? 'waiting';
    }

    const p = this.plant;
    p.crusherAmps = num(twin.get('CR-01'), 'amps');
    for (const o of twin.list('conveyor')) p.cv[o.id] = num(o, 'throughput');
    const cv2 = twin.get('CV-02');
    p.chuteLevel = num(cv2, 'chuteFill');
    p.chuteBlocked = !!cv2?.props.chuteBlocked;
    p.screenVib = num(twin.get('SC-01'), 'vibration');
    p.excavatorHealth = ['EX-01', 'EX-02'].map((id) => num(twin.get(id), 'maintHealth', 100));
    p.sumpLevel = num(twin.get('SUMP-01'), 'level');
    p.radarDisp = num(twin.get('RAD-01'), 'displacement');
    p.shiploaderBoom = num(twin.get('SL-01'), 'boom');
  }

  private syncVehicles(type: string, out: VehicleView[]) {
    const now = performance.now() / 1000;
    for (const o of twin.list(type)) {
      let v = this.byId.get(o.id) as VehicleView | undefined;
      if (!v) {
        v = {
          id: o.id,
          type,
          s: 0,
          speed: 0,
          phase: 'to-load',
          loaded: false,
          payload: 0,
          bedTilt: 0,
          health: 100,
          fuel: 100,
          engineTemp: 85,
          lastCycle: 0,
          cycles: 0,
          fatigue: 0,
          overspeed: false,
          pos: new THREE.Vector3(),
          dir: new THREE.Vector3(1, 0, 0),
          status: 'ok',
        };
        this.byId.set(o.id, v);
        out.push(v);
      }
      const q = o.props;
      v.s = num(o, 'routeDistance');
      v.speed = num(o, 'speed');
      v.phase = (q.phase as VehiclePhase) ?? 'to-load';
      v.loaded = !!q.loaded;
      v.payload = num(o, 'payload');
      v.bedTilt = num(o, 'bedTilt');
      v.health = num(o, 'health', 100);
      v.fuel = num(o, 'fuel', 100);
      v.engineTemp = num(o, 'engineTemp', 85);
      v.lastCycle = num(o, 'lastCycle');
      v.cycles = num(o, 'cycles');
      v.fatigue = num(o, 'fatigue');
      v.overspeed = !!q.overspeed;
      vec(q.position, v.pos);
      vec(q.direction, v.dir);
      if (Number.isFinite(v.pos.x + v.pos.y + v.pos.z)) {
        // Fixes every few seconds: glide between them, facing the way it travels.
        this.fix.copy(v.pos);
        if (this.glide.step(o.id, this.fix, now, v.pos)) {
          const d = this.glide.direction(o.id);
          if (d) v.dir.set(d.x, 0, d.z);
        }
      }
      // GPS altitude is off by metres: a truck from a tracker drives on the ground.
      if (q.trackerId !== undefined && Number.isFinite(v.pos.x + v.pos.z)) v.pos.y = heightAt(v.pos.x, v.pos.z);
      v.status = (q.status as VehicleView['status']) ?? 'ok';
    }
    // A truck the twin no longer has (removed in the Studio) leaves the scene.
    if (out.length !== twin.list(type).length)
      for (let i = out.length - 1; i >= 0; i--)
        if (!twin.get(out[i].id)) {
          this.byId.delete(out[i].id);
          this.glide.forget(out[i].id);
          out.splice(i, 1);
        }
  }

  /** World position of a thermal hotspot on a stockpile cone. */
  hotspotWorld(sp: StockpileView, h: HotspotView) {
    const k = pileScale(sp);
    const r = sp.radius * k * h.rf;
    return new THREE.Vector3(sp.center.x + Math.cos(h.ang) * r, sp.center.y + sp.height * k * (1 - h.rf), sp.center.z + Math.sin(h.ang) * r);
  }
}

/** The scene's view of the platform, shared by the scene modules. */
export const sceneData = new SceneData();
