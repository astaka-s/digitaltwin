import * as THREE from 'three';
import type { Zone, ZoneContext } from '../core/zone';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, mesh, snapToGround, tagPickable } from '../core/builders';
import { buildContainerHut, buildLightTower } from '../core/props';
import { heightAt, pitInset } from '../terrain/heightfield';
import { HAUL_LOOP, LAYOUT, ROAD_CENTER, ROAD_WIDTH, STATIONS, ZONE_LABELS, sampleRoute } from '../../data/siteLayout';
import { sceneData, type VehicleView } from '../../twin/sceneData';
import { truckParts, TRUCK_SCALE } from './truckModel';
import { DustSystem } from './dust';

/** Trucks that can join after start-up without rebuilding the fleet. */
const SPARE_TRUCKS = 24;
import { buildRoadSurface } from './road';

/**
 * Haul corridor: draped road surface with safety windrows, weighbridge,
 * fuel bay, and an instanced fleet of 14 rigid dump trucks driven by the
 * telemetry fleet simulator (one draw call per truck part for the whole fleet).
 */

const STATUS_COLORS: Record<VehicleView['status'], THREE.Color> = {
  ok: new THREE.Color('#2fd4a3'),
  warn: new THREE.Color('#f5b301'),
  alarm: new THREE.Color('#ff3b30'),
  idle: new THREE.Color('#7f93a6'),
};

export class HaulCorridorZone implements Zone {
  readonly name = 'haul';
  readonly root = new THREE.Group();
  private parts: Record<string, THREE.InstancedMesh> = {};
  private fleet: VehicleView[] = [];
  private m4 = new THREE.Matrix4();
  private bedM = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YZX');
  private one = new THREE.Vector3(TRUCK_SCALE, TRUCK_SCALE, TRUCK_SCALE);
  private pivot = new THREE.Matrix4().makeTranslation(-4.6, 2.6, 0);
  private pivotInv = new THREE.Matrix4().makeTranslation(4.6, -2.6, 0);
  private rot = new THREE.Matrix4();
  private loadScale = new THREE.Matrix4();
  private barrier: THREE.Group;
  private wbLight: THREE.Mesh;
  private wbLightMat = new THREE.MeshBasicMaterial({ color: '#2fd4a3' });
  /** Mesh → truck id mapping for picking. */
  /** Trucks with open alerts → glow colour (set by ObjectHighlights). */
  truckAlerts = new Map<string, THREE.Color>();
  readonly dust = new DustSystem();
  private white = new THREE.Color(1, 1, 1);
  private tint = new THREE.Color();

  constructor() {
    this.root.name = 'HaulCorridorZone';
    this.buildRoad();
    this.barrier = new THREE.Group();
    this.wbLight = new THREE.Mesh();
    this.buildWeighbridge();
    this.buildFuelBay();
    this.buildFleet();
    this.root.add(this.dust.points);
    const wb = LAYOUT.weighbridge;
    this.root.add(buildLightTower(wb.x - 62, wb.z - 8, 0.4));
    this.root.add(buildLightTower(wb.x + 36, wb.z + 16, -0.8));
    // Label over the open stretch of HR-1 between the pit and the CPP.
    const mid = ROAD_CENTER[Math.floor(ROAD_CENTER.length * 0.72)];
    const label = makeLabel(ZONE_LABELS.haul, { px: 1.15 });
    label.position.set(mid.x, mid.y + 26, mid.z);
    label.userData.flyTo = { preset: 'haul' };
    this.root.add(label);
  }

  private buildRoad() {
    this.root.add(
      buildRoadSurface(ROAD_CENTER, ROAD_WIDTH, {
        name: 'haul-road',
        // Windrows only outside the pit (the in-pit ramp has its own bench edges).
        berm: (x, z, i, n) => pitInset(x, z) < -8 && i > 4 && i < n - 6,
      }),
    );
  }

  private buildWeighbridge() {
    const m = materials();
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    sampleRoute(HAUL_LOOP, STATIONS.weighbridge, pos, dir);
    const yaw = Math.atan2(-dir.z, dir.x);
    const wb = new THREE.Group();
    wb.rotation.y = yaw;
    // Deck flush with the road surface, concrete approach ramps.
    wb.add(box(22, 0.35, 5.2, m.steelDark, 0, 0.05, 0));
    wb.add(box(22.4, 0.1, 5.6, m.concrete, 0, -0.12, 0));
    for (let i = -10; i <= 10; i += 2.5) wb.add(box(0.12, 0.05, 5.0, m.galv, i, 0.25, 0));
    for (const x of [-11.5, 11.5]) {
      wb.add(box(0.5, 1.0, 0.5, m.yellow, x, 0.5, 3.2));
      wb.add(box(0.5, 1.0, 0.5, m.yellow, x, 0.5, -3.2));
    }
    // Boom barrier and traffic light at exit end
    const post = box(0.5, 1.4, 0.5, m.steel, 12, 0.7, -3.6);
    wb.add(post);
    this.barrier.position.set(12, 1.25, -3.6);
    const arm = box(0.18, 0.18, 6.4, m.red, 0, 0, 3.2);
    this.barrier.add(arm);
    wb.add(this.barrier);
    wb.add(cyl(0.12, 0.12, 4.5, m.steel, 8, 12, 2.25, 3.6));
    this.wbLight = mesh(new THREE.SphereGeometry(0.32, 12, 8), this.wbLightMat, false);
    this.wbLight.userData.noXray = true;
    this.wbLight.position.set(12, 4.6, 3.6);
    this.wbLight.userData.noBake = true;
    this.barrier.userData.dynamic = true;
    wb.add(this.wbLight);
    // Control hut beside the deck
    const hut = buildContainerHut(6, 3, m.tankWhite);
    hut.position.set(0, 0, -9.5);
    wb.add(hut);
    snapToGround(wb, pos.x, pos.z, 11, 3);
    tagPickable(wb, 'WB-01', 'machine');
    this.root.add(wb);
  }

  private buildFuelBay() {
    const m = materials();
    const fb = new THREE.Group();
    fb.add(box(26, 0.3, 16, m.concrete, 0, 0.0, 0));
    // Bund walls
    for (const [w, d, x, z] of [
      [18, 0.4, 0, -7.6],
      [18, 0.4, 0, 0.4],
      [0.4, 8, -9, -3.6],
      [0.4, 8, 9, -3.6],
    ])
      fb.add(box(w, 1.2, d, m.concrete, x, 0.6, z));
    for (const z of [-5.4, -1.8]) {
      const tank = mesh(new THREE.CylinderGeometry(1.5, 1.5, 15, 24), m.tankWhite);
      tank.rotation.z = Math.PI / 2;
      tank.position.set(0, 2.2, z);
      fb.add(tank);
      for (const x of [-5, 0, 5]) fb.add(box(0.5, 0.8, 2.6, m.concrete, x, 0.5, z));
    }
    // Canopy + dispensers
    for (const x of [-6, 6]) for (const z of [3.5, 7.5]) fb.add(cyl(0.2, 0.2, 6, m.steel, 8, x, 3, z));
    fb.add(box(14, 0.4, 6, m.cladding, 0, 6.1, 5.5));
    fb.add(box(14.2, 0.6, 0.1, m.yellow, 0, 6.1, 8.5));
    for (const x of [-3, 3]) {
      fb.add(box(1, 1.8, 0.7, m.red, x, 0.9, 5.5));
      fb.add(box(0.8, 0.5, 0.05, m.glass, x, 1.4, 5.86));
    }
    fb.rotation.y = 0.15;
    snapToGround(fb, LAYOUT.fuelBay.x, LAYOUT.fuelBay.z, 13, 8);
    tagPickable(fb, 'FB-01', 'machine');
    this.root.add(fb);
  }

  private buildFleet() {
    const m = materials();
    const p = truckParts();
    const mk = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => {
      // Room for trucks added later (a tracker connected in the Studio); `count` follows the fleet.
      const im = new THREE.InstancedMesh(geo, mat, sceneData.fleet.length + SPARE_TRUCKS);
      im.count = sceneData.fleet.length;
      im.castShadow = shadow;
      im.receiveShadow = true;
      im.name = `truck-${name}`;
      im.userData.truckPart = true;
      im.frustumCulled = false;
      this.parts[name] = im;
      this.root.add(im);
      return im;
    };
    // Painted parts multiply a vertex-colour dust gradient; own clones so the
    // shared library materials (used by excavators etc.) stay untouched.
    const withDust = (mat: THREE.MeshStandardMaterial) => Object.assign(mat.clone(), { vertexColors: true });
    const paint = withDust(m.yellow);
    paint.roughness = 0.42;
    const bedPaint = withDust(m.yellowDirty);
    mk('chassis', p.chassis, withDust(m.steelDark));
    mk('body', p.body, paint);
    mk('glass', p.glass, m.glass, false);
    mk('wheels', p.wheels, m.rubber);
    mk('rims', p.rims, new THREE.MeshStandardMaterial({ color: '#b7b2a6', roughness: 0.55, metalness: 0.55 }));
    mk('trim', p.trim, m.steelDark);
    mk('lights', p.lights, new THREE.MeshBasicMaterial({ color: '#fff1c8' }), false);
    mk('bed', p.bed, bedPaint);
    mk('load', p.load, m.coal);
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    const beacon = mk('beacon', p.beacon, beaconMat, false);
    for (let i = 0; i < sceneData.fleet.length + SPARE_TRUCKS; i++) {
      beacon.setColorAt(i, STATUS_COLORS.ok);
      for (const part of ['body', 'bed', 'chassis']) this.parts[part].setColorAt(i, this.white);
    }
  }

  update(dt: number, ctx: ZoneContext) {
    this.fleet = ctx.stream.fleet;
    const shown = Math.min(this.fleet.length, (Object.values(this.parts)[0]?.instanceMatrix.count ?? 0));
    for (const im of Object.values(this.parts)) im.count = shown;
    this.dust.update(dt, this.fleet);
    const { chassis, body, glass, wheels, rims, trim, lights, bed, load, beacon } = this.parts;
    let anyOnWb = false;
    this.fleet.forEach((t, i) => {
      if (i >= shown) return;
      const yaw = Math.atan2(-t.dir.z, t.dir.x);
      const pitch = Math.asin(THREE.MathUtils.clamp(t.dir.y, -0.5, 0.5));
      this.e.set(0, yaw, pitch, 'YZX');
      this.q.setFromEuler(this.e);
      this.m4.compose(t.pos, this.q, this.one);
      chassis.setMatrixAt(i, this.m4);
      body.setMatrixAt(i, this.m4);
      glass.setMatrixAt(i, this.m4);
      wheels.setMatrixAt(i, this.m4);
      rims.setMatrixAt(i, this.m4);
      trim.setMatrixAt(i, this.m4);
      lights.setMatrixAt(i, this.m4);
      beacon.setMatrixAt(i, this.m4);
      // Bed tilts about the rear pivot when dumping.
      this.rot.makeRotationZ(t.bedTilt * 0.85);
      this.bedM.copy(this.m4).multiply(this.pivot).multiply(this.rot).multiply(this.pivotInv);
      bed.setMatrixAt(i, this.bedM);
      const fill = Math.min(1, t.payload / 91);
      this.loadScale.makeScale(Math.max(0.001, Math.sqrt(fill)), Math.max(0.001, fill), Math.max(0.001, Math.sqrt(fill)));
      // Scale the coal heap about its own base inside the bed.
      const base = new THREE.Matrix4().makeTranslation(-1.0, 3.1, 0);
      const baseInv = new THREE.Matrix4().makeTranslation(1.0, -3.1, 0);
      load.setMatrixAt(i, this.bedM.clone().multiply(base).multiply(this.loadScale).multiply(baseInv));
      // Alerted trucks pulse in the alert colour across body, bed and chassis.
      const alertColor = this.truckAlerts.get(t.id);
      if (alertColor) {
        const k = 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(ctx.wall * 5));
        this.tint
          .copy(this.white)
          .lerp(alertColor, k)
          .multiplyScalar(1 + k * 0.6);
      } else this.tint.copy(this.white);
      body.setColorAt(i, this.tint);
      bed.setColorAt(i, this.tint);
      chassis.setColorAt(i, this.tint);
      const col = STATUS_COLORS[t.status];
      const blink = t.status === 'alarm' ? (Math.sin(ctx.wall * 10) > 0 ? 1 : 0.15) : 1;
      beacon.setColorAt(i, col.clone().multiplyScalar(blink * 1.6));
      if (Math.abs(t.s - STATIONS.weighbridge) < 14 && t.loaded) anyOnWb = true;
    });
    for (const im of Object.values(this.parts)) im.instanceMatrix.needsUpdate = true;
    for (const im of [beacon, body, bed, chassis]) if (im.instanceColor) im.instanceColor.needsUpdate = true;

    // Weighbridge barrier lifts and light turns red while a truck is weighed.
    this.barrier.rotation.x = THREE.MathUtils.lerp(this.barrier.rotation.x, anyOnWb ? -1.3 : 0, 0.08);
    this.wbLightMat.color.set(anyOnWb ? '#ff3b30' : '#2fd4a3');
  }

  /** Resolve a raycast hit on any truck instanced mesh. */
  truckIdFromHit(obj: THREE.Object3D, instanceId: number | undefined) {
    if (!obj.userData.truckPart || instanceId === undefined || !obj.name.startsWith('truck-')) return null;
    return this.fleet[instanceId]?.id ?? null;
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const t = this.fleet.find((f) => f.id === id);
    if (t) {
      out.copy(t.pos);
      return true;
    }
    if (id === 'WB-01') {
      out.set(LAYOUT.weighbridge.x, heightAt(LAYOUT.weighbridge.x, LAYOUT.weighbridge.z), LAYOUT.weighbridge.z);
      return true;
    }
    if (id === 'FB-01') {
      out.set(LAYOUT.fuelBay.x, heightAt(LAYOUT.fuelBay.x, LAYOUT.fuelBay.z), LAYOUT.fuelBay.z);
      return true;
    }
    return false;
  }
}
