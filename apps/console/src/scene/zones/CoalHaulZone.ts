import * as THREE from 'three';
import type { Zone, ZoneContext } from '../core/zone';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, snapToGround, tagPickable } from '../core/builders';
import { buildContainerHut, buildLightTower } from '../core/props';
import { heightAt } from '../terrain/heightfield';
import { CHECKPOINTS, COAL_DUMP_POSE, COAL_LOAD_POSE, COAL_ROAD_CENTER, COAL_ROAD_WIDTH, ZONE_LABELS } from '../../data/siteLayout';
import { sceneData, type VehicleView } from '../../twin/sceneData';
import { twin } from '../../twin/platform';
import { LOADER_CYCLE, LOADER_STATIONS, loaderPose, loaderProgress, yawOfHeading } from '../../demo/machines';
import { TRUCK_SCALE } from './truckModel';
import { tipperParts, TIPPER_HINGE, TIPPER_LOAD_BASE } from './tipperModel';
import { DustSystem } from './dust';

/** Trucks that can join after start-up without rebuilding the fleet. */
const SPARE_TRUCKS = 24;
import { buildRoadSurface } from './road';

/**
 * Coal haul road CHR-1 (CPP clean coal stockpile → port stockyard): a narrower
 * two-lane road with turnarounds, an instanced fleet of contractor 6×4
 * tippers driven by the telemetry simulator, and a wheel loader (WL-01) that
 * shuttles between the stockpile toe and whichever tipper is at the loadout.
 */

const STATUS_COLORS: Record<VehicleView['status'], THREE.Color> = {
  ok: new THREE.Color('#2fd4a3'),
  warn: new THREE.Color('#f5b301'),
  alarm: new THREE.Color('#ff3b30'),
  idle: new THREE.Color('#7f93a6'),
};

// Contractor liveries: cab / tipping body colours (cycled per truck).
const CAB_COLORS = ['#eceae4', '#e3e8ec', '#d9d2c2', '#c23a2e', '#2f6aa3', '#eceae4', '#e8e1cf'].map((c) => new THREE.Color(c));
const BODY_COLORS = ['#7b2b23', '#8a8f93', '#b88a2a', '#5d6a72', '#7b2b23'].map((c) => new THREE.Color(c));

const S = TRUCK_SCALE;

function buildLoader() {
  // Generic ~20 t articulated wheel loader, authored at real size (~8.4 m long).
  const m = materials();
  const root = new THREE.Group();
  root.name = 'WL-01';
  const rear = new THREE.Group();
  root.add(rear);
  rear.add(box(3.2, 1.5, 2.3, m.yellow, -1.9, 1.75, 0)); // engine hood
  rear.add(box(0.5, 1.2, 2.4, m.steelDark, -3.55, 1.6, 0)); // counterweight
  rear.add(box(1.6, 1.9, 1.8, m.yellow, -0.4, 2.9, 0)); // cab
  rear.add(box(1.62, 1.1, 1.82, m.glass, -0.35, 3.25, 0));
  rear.add(box(1.8, 0.1, 2.0, m.yellow, -0.4, 3.9, 0)); // roof
  rear.add(cyl(0.08, 0.08, 1.0, m.steelDark, 8, -2.6, 3.0, 0.6)); // exhaust
  const front = new THREE.Group();
  root.add(front);
  front.add(box(2.2, 1.0, 1.5, m.yellow, 1.2, 1.4, 0)); // front frame
  const wheels: THREE.Mesh[] = [];
  for (const x of [-2.1, 1.4]) {
    for (const z of [-1.15, 1.15]) {
      const w = cyl(0.85, 0.85, 0.62, m.rubber, 18, x, 0.85, z);
      w.rotation.x = Math.PI / 2;
      (x < 0 ? rear : front).add(w);
      wheels.push(w);
    }
  }
  // Lift arms pivot at the front frame; bucket pivots at the arm tip.
  const arms = new THREE.Group();
  arms.position.set(1.0, 2.0, 0);
  front.add(arms);
  arms.add(box(2.9, 0.35, 0.22, m.yellow, 1.45, 0, 0.75));
  arms.add(box(2.9, 0.35, 0.22, m.yellow, 1.45, 0, -0.75));
  arms.add(box(0.3, 0.3, 1.5, m.yellow, 1.6, 0, 0));
  const bucket = new THREE.Group();
  bucket.position.set(2.9, 0, 0);
  arms.add(bucket);
  bucket.add(box(0.12, 1.1, 2.9, m.steelDark, 0.55, -0.3, 0)); // back plate
  bucket.add(box(1.15, 0.1, 2.9, m.steelDark, 1.05, -0.85, 0)); // floor / cutting edge
  bucket.add(box(1.15, 1.1, 0.08, m.steelDark, 1.05, -0.3, 1.43));
  bucket.add(box(1.15, 1.1, 0.08, m.steelDark, 1.05, -0.3, -1.43));
  const heap = box(1.0, 0.5, 2.6, m.coal, 1.05, -0.55, 0);
  bucket.add(heap);
  root.scale.setScalar(S);
  for (const o of [root, front, rear, arms, bucket]) o.userData.dynamic = true;
  return { root, arms, bucket, heap, wheels };
}

export class CoalHaulZone implements Zone {
  readonly name = 'coal';
  readonly root = new THREE.Group();
  private parts: Record<string, THREE.InstancedMesh> = {};
  private fleet: VehicleView[] = [];
  /** Trucks with open alerts → glow colour (set by ObjectHighlights). */
  truckAlerts = new Map<string, THREE.Color>();
  readonly dust = new DustSystem({ rear: 1.7 * S, side: 1.0 * S, scale: 0.6, maxRate: 10 });
  private m4 = new THREE.Matrix4();
  private bedM = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YZX');
  private one = new THREE.Vector3(S, S, S);
  private hinge = new THREE.Matrix4().makeTranslation(TIPPER_HINGE.x, TIPPER_HINGE.y, 0);
  private hingeInv = new THREE.Matrix4().makeTranslation(-TIPPER_HINGE.x, -TIPPER_HINGE.y, 0);
  private loadBase = new THREE.Matrix4().makeTranslation(TIPPER_LOAD_BASE.x, TIPPER_LOAD_BASE.y, 0);
  private loadBaseInv = new THREE.Matrix4().makeTranslation(-TIPPER_LOAD_BASE.x, -TIPPER_LOAD_BASE.y, 0);
  private rot = new THREE.Matrix4();
  private loadScale = new THREE.Matrix4();
  private tint = new THREE.Color();
  private white = new THREE.Color(1, 1, 1);
  private loader = buildLoader();
  private loaderPile = new THREE.Vector3();
  private loaderTruck = new THREE.Vector3();
  private loaderPhase = 0;

  constructor() {
    this.root.name = 'CoalHaulZone';
    this.root.add(
      buildRoadSurface(COAL_ROAD_CENTER, COAL_ROAD_WIDTH, {
        name: 'coal-road',
        berm: (_x, _z, i, n) => i > 3 && i < n - 4,
        padRadius: 11,
      }),
    );
    this.buildFleet();
    this.buildLoadout();
    this.root.add(this.dust.points);

    const mid = COAL_ROAD_CENTER[Math.floor(COAL_ROAD_CENTER.length * 0.3)];
    const label = makeLabel(ZONE_LABELS.coal, { px: 1.0 });
    label.position.set(mid.x, mid.y + 40, mid.z);
    label.userData.flyTo = { preset: 'coal' };
    this.root.add(label);
    this.buildCheckpoints();
    this.root.add(buildLightTower(COAL_DUMP_POSE.pos.x + 16, COAL_DUMP_POSE.pos.z + 14, 0.6));
  }

  /** Pos Martani / Simpang Telkom: guard post, boom gate across the road, label. */
  private buildCheckpoints() {
    const m = materials();
    for (const cp of CHECKPOINTS) {
      const side = new THREE.Vector3(-cp.dir.z, 0, cp.dir.x);
      const yaw = Math.atan2(-cp.dir.z, cp.dir.x);
      const hutX = cp.pos.x + side.x * (COAL_ROAD_WIDTH / 2 + 7);
      const hutZ = cp.pos.z + side.z * (COAL_ROAD_WIDTH / 2 + 7);
      const g = new THREE.Group();
      g.rotation.y = yaw;
      const hut = buildContainerHut(6, 3, m.tankWhite);
      g.add(hut);
      // Boom gate post at the road edge, arm across the inbound lane (raised).
      g.add(box(0.5, 1.4, 0.5, m.steel, 2.5, 0.7, -4.2));
      const arm = box(0.16, 0.16, 6.2, m.red, 2.5, 1.35, -7.4);
      arm.rotation.x = -0.9;
      g.add(arm);
      g.add(box(4.2, 0.12, 3.2, m.cladding, 0, 3.1, 0)); // canopy
      snapToGround(g, hutX, hutZ, 3, 1.6);
      tagPickable(g, cp.id, 'machine');
      this.root.add(g);
      const l = makeLabel(cp.name, { px: 0.95, color: '#f5b301' });
      l.position.set(cp.pos.x, cp.pos.y + 22, cp.pos.z);
      l.userData.flyTo = { entity: cp.id, kind: 'machine' };
      this.root.add(l);
    }
  }

  private buildLoadout() {
    // Loader works between the clean coal stockpile toe and the tipper's flank.
    const L = COAL_LOAD_POSE;
    this.loaderTruck.set(LOADER_STATIONS.truck.x, 0, LOADER_STATIONS.truck.z);
    this.loaderPile.set(LOADER_STATIONS.pile.x, 0, LOADER_STATIONS.pile.z);
    const lo = this.loader;
    lo.root.position.copy(this.loaderPile).setY(heightAt(this.loaderPile.x, this.loaderPile.z));
    tagPickable(lo.root, 'WL-01', 'machine');
    this.root.add(lo.root);
    this.root.add(buildLightTower(L.pos.x - 12, L.pos.z + 10, -0.4));
  }

  private buildFleet() {
    const m = materials();
    const p = tipperParts();
    const mk = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => {
      // Room for trucks added later (a tracker connected in the Studio); `count` follows the fleet.
      const im = new THREE.InstancedMesh(geo, mat, sceneData.coalFleet.length + SPARE_TRUCKS);
      im.count = sceneData.coalFleet.length;
      im.castShadow = shadow;
      im.receiveShadow = true;
      im.name = `tipper-${name}`;
      im.userData.truckPart = true;
      im.frustumCulled = false;
      this.parts[name] = im;
      this.root.add(im);
      return im;
    };
    const paint = (rough: number) => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: rough, metalness: 0.15, vertexColors: true });
    mk('chassis', p.chassis, Object.assign(m.steelDark.clone(), { vertexColors: true }));
    mk('cab', p.cab, paint(0.38));
    mk('glass', p.glass, m.glass, false);
    mk('trim', p.trim, m.steelDark);
    mk('lights', p.lights, new THREE.MeshBasicMaterial({ color: '#fff1c8' }), false);
    mk('tail', p.tail, new THREE.MeshBasicMaterial({ color: '#d0281e' }), false);
    mk('wheels', p.wheels, m.rubber);
    mk('rims', p.rims, new THREE.MeshStandardMaterial({ color: '#c9c6bd', roughness: 0.45, metalness: 0.6 }));
    mk('body', p.body, paint(0.6));
    mk('load', p.load, m.coal);
    mk('beacon', p.beacon, new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), false);
    for (let i = 0; i < sceneData.coalFleet.length + SPARE_TRUCKS; i++) {
      this.parts.cab.setColorAt(i, CAB_COLORS[i % CAB_COLORS.length]);
      this.parts.body.setColorAt(i, BODY_COLORS[i % BODY_COLORS.length]);
      this.parts.chassis.setColorAt(i, this.white);
      this.parts.beacon.setColorAt(i, STATUS_COLORS.ok);
    }
  }

  update(dt: number, ctx: ZoneContext) {
    this.fleet = ctx.stream.coalFleet;
    const shown = Math.min(this.fleet.length, (Object.values(this.parts)[0]?.instanceMatrix.count ?? 0));
    for (const im of Object.values(this.parts)) im.count = shown;
    this.dust.update(dt, this.fleet);
    const P = this.parts;
    const rigid = [P.chassis, P.cab, P.glass, P.trim, P.lights, P.tail, P.wheels, P.rims, P.beacon];
    let loading: VehicleView | null = null;
    this.fleet.forEach((t, i) => {
      if (i >= shown) return;
      if (t.phase === 'loading') loading = t;
      const yaw = Math.atan2(-t.dir.z, t.dir.x);
      const pitch = Math.asin(THREE.MathUtils.clamp(t.dir.y, -0.5, 0.5));
      this.e.set(0, yaw, pitch, 'YZX');
      this.q.setFromEuler(this.e);
      this.m4.compose(t.pos, this.q, this.one);
      for (const im of rigid) im.setMatrixAt(i, this.m4);
      // Body tips about its rear hinge (~50° at full raise).
      this.rot.makeRotationZ(t.bedTilt * 0.87);
      this.bedM.copy(this.m4).multiply(this.hinge).multiply(this.rot).multiply(this.hingeInv);
      P.body.setMatrixAt(i, this.bedM);
      const fill = Math.min(1, t.payload / 30);
      this.loadScale.makeScale(Math.max(0.001, 0.4 + 0.6 * Math.sqrt(fill)), Math.max(0.001, fill), Math.max(0.001, 0.6 + 0.4 * Math.sqrt(fill)));
      P.load.setMatrixAt(i, this.bedM.clone().multiply(this.loadBase).multiply(this.loadScale).multiply(this.loadBaseInv));

      const alert = this.truckAlerts.get(t.id);
      const k = alert ? 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(ctx.wall * 5)) : 0;
      const tintFor = (base: THREE.Color) =>
        alert
          ? this.tint
              .copy(base)
              .lerp(alert, k)
              .multiplyScalar(1 + k * 0.6)
          : base;
      P.cab.setColorAt(i, tintFor(CAB_COLORS[i % CAB_COLORS.length]));
      P.body.setColorAt(i, tintFor(BODY_COLORS[i % BODY_COLORS.length]));
      P.chassis.setColorAt(i, tintFor(this.white));
      const blink = t.status === 'alarm' ? (Math.sin(ctx.wall * 10) > 0 ? 1 : 0.15) : 1;
      P.beacon.setColorAt(i, this.tint.copy(STATUS_COLORS[t.status]).multiplyScalar(blink * 1.6));
    });
    for (const im of Object.values(P)) im.instanceMatrix.needsUpdate = true;
    for (const im of [P.cab, P.body, P.chassis, P.beacon]) if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.updateLoader(dt, loading);
  }

  /**
   * WL-01 shuttles pile → tipper while one is loading; otherwise idles at the pile.
   * Drawn where its GNSS says it is (the twin's position and heading); the arms
   * and bucket follow how far along the pile → truck run it is. Without data
   * (the demo source paused or removed) it runs the same motion on its own.
   */
  private updateLoader(dt: number, loading: VehicleView | null) {
    const lo = this.loader;
    const o = twin.get('WL-01')?.props;
    const pos = Array.isArray(o?.position) ? (o.position as number[]) : undefined;
    let x: number, z: number, yaw: number, u: number, ph: number;
    if (pos && typeof o?.heading === 'number') {
      x = pos[0];
      z = pos[2];
      yaw = yawOfHeading(o.heading);
      u = loaderProgress(x, z);
      // Heading out to the truck with a full bucket, or back to the pile.
      const out = u >= (this.prevU ?? u) && !(u > 0.97 && this.lastPh > 0.5);
      ph = out ? u / 2 : 1 - u / 2;
    } else {
      if (loading || this.loaderPhase % 1 > 0.02) this.loaderPhase += dt / LOADER_CYCLE;
      const p = loaderPose(this.loaderPhase);
      ({ x, z, yaw, u, ph } = p);
    }
    this.lastPh = ph;
    lo.root.position.set(x, heightAt(x, z), z);
    lo.root.rotation.y = yaw;
    const atTruck = THREE.MathUtils.smoothstep(u, 0.6, 0.95);
    lo.arms.rotation.z = THREE.MathUtils.lerp(-0.12, 0.62, atTruck);
    const dumping = ph > 0.42 && ph < 0.58;
    lo.bucket.rotation.z = dumping ? -0.95 : THREE.MathUtils.lerp(0.05, 0.35, atTruck);
    lo.heap.visible = ph < 0.47 || ph > 0.9;
    const roll = (u - (this.prevU ?? u)) * 14;
    this.prevU = u;
    for (const w of lo.wheels) w.rotation.y -= roll;
  }
  private lastPh = 0;
  private prevU?: number;

  truckIdFromHit(obj: THREE.Object3D, instanceId: number | undefined) {
    if (!obj.userData.truckPart || instanceId === undefined || !obj.name.startsWith('tipper-')) return null;
    return this.fleet[instanceId]?.id ?? null;
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const t = this.fleet.find((f) => f.id === id);
    if (t) {
      out.copy(t.pos);
      return true;
    }
    if (id === 'WL-01') {
      out.copy(this.loader.root.position);
      return true;
    }
    const cp = CHECKPOINTS.find((c) => c.id === id);
    if (cp) {
      out.copy(cp.pos);
      return true;
    }
    return false;
  }
}
