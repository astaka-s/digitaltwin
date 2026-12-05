import * as THREE from 'three';
import type { Zone, ZoneContext } from '../core/zone';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, mesh, snapToGround, strut, tagPickable } from '../core/builders';
import { createWaterMaterial } from '../core/water';
import { buildLightTower, buildWorker } from '../core/props';
import { heightAt, PIT, pitInset, SUMP } from '../terrain/heightfield';
import { LAYOUT, LOAD_POSE, ZONE_LABELS } from '../../data/siteLayout';

/**
 * Open pit: terraced benches come from the shared heightfield. This module adds
 * two articulated hydraulic excavators running dig → swing → dump cycles, the
 * dewatering sump with a level-driven water shader and pump line, slope
 * stability radar on the crest, lighting towers and ground crew.
 */

interface Excavator {
  id: string;
  root: THREE.Group;
  upper: THREE.Group;
  boom: THREE.Group;
  stick: THREE.Group;
  bucket: THREE.Group;
  digYaw: number;
  dumpYaw: number;
  phase: number;
  period: number;
}

function buildExcavator(id: string): Excavator {
  const m = materials();
  const root = new THREE.Group();
  root.name = id;

  // Undercarriage: two crawler tracks (local +x = forward)
  for (const z of [-2.2, 2.2]) {
    const track = new THREE.Group();
    track.add(box(7.4, 1.3, 1.2, m.steelDark, 0, 0.65, 0));
    for (const x of [-3.4, 3.4]) {
      const idler = mesh(new THREE.CylinderGeometry(0.65, 0.65, 1.2, 14), m.steelDark);
      idler.rotation.x = Math.PI / 2;
      idler.position.set(x, 0.65, 0);
      track.add(idler);
    }
    track.position.z = z;
    root.add(track);
  }
  root.add(box(3.2, 0.9, 3.4, m.steelDark, 0, 1.6, 0));
  root.add(cyl(1.4, 1.4, 0.4, m.steel, 20, 0, 2.1, 0));

  const upper = new THREE.Group();
  upper.position.y = 2.3;
  root.add(upper);
  upper.add(box(6.2, 2.4, 4.6, m.yellow, -0.6, 1.2, 0));
  upper.add(box(2.0, 2.1, 4.6, m.steelDark, -4.2, 1.1, 0)); // counterweight
  upper.add(box(2.3, 2.3, 2.0, m.yellow, 1.6, 3.3, -1.2)); // cab
  upper.add(box(2.32, 1.1, 1.6, m.glass, 1.62, 3.6, -1.2));
  upper.add(box(1.2, 0.2, 4.0, m.galv, -2.0, 2.5, 0));
  upper.add(cyl(0.18, 0.18, 1.4, m.steelDark, 8, -2.8, 3.0, 1.4)); // exhaust
  upper.add(box(0.6, 0.18, 0.18, m.orange, 0.6, 2.5, -2.4)); // beacon bar

  const boom = new THREE.Group();
  boom.position.set(2.1, 1.8, 0.8);
  upper.add(boom);
  const boomLen = 9.5;
  boom.add(box(boomLen, 1.1, 1.1, m.yellow, boomLen / 2, 0, 0));
  boom.add(strut(new THREE.Vector3(0.6, -1.1, 0.7), new THREE.Vector3(5.2, -0.3, 0.7), 0.22, m.galv, 8));
  boom.add(strut(new THREE.Vector3(0.6, -1.1, -0.7), new THREE.Vector3(5.2, -0.3, -0.7), 0.22, m.galv, 8));

  const stick = new THREE.Group();
  stick.position.set(boomLen, 0, 0);
  boom.add(stick);
  const stickLen = 5.2;
  stick.add(box(stickLen, 0.85, 0.85, m.yellow, stickLen / 2, 0, 0));
  stick.add(strut(new THREE.Vector3(-0.5, 0.7, 0), new THREE.Vector3(2.5, 0.6, 0), 0.18, m.galv, 8));

  const bucket = new THREE.Group();
  bucket.position.set(stickLen, 0, 0);
  stick.add(bucket);
  bucket.add(box(1.8, 1.6, 2.6, m.steelDark, 0.9, -0.6, 0));
  for (let i = -1; i <= 1; i += 0.5) bucket.add(box(0.5, 0.15, 0.2, m.steel, 2.0, -1.35, i));

  for (const d of [upper, boom, stick, bucket]) d.userData.dynamic = true;
  return { id, root, upper, boom, stick, bucket, digYaw: 0, dumpYaw: 0, phase: 0, period: 16 };
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export class OpenPitZone implements Zone {
  readonly name = 'pit';
  readonly root = new THREE.Group();
  private excavators: Excavator[] = [];
  private sumpWater: THREE.Mesh;
  private sumpMat: THREE.ShaderMaterial;
  private radarHead: THREE.Group;
  private radarBeam: THREE.Mesh;
  private radarBeamMat: THREE.MeshBasicMaterial;
  private wallOverlay: THREE.Mesh;

  constructor() {
    this.root.name = 'OpenPitZone';
    const m = materials();

    // ── Excavators ───────────────────────────────────────────
    const lp = LOAD_POSE.pos;
    const right = new THREE.Vector3(-LOAD_POSE.dir.z, 0, LOAD_POSE.dir.x).normalize();
    // Excavators are matched to the truck class (~0.7 of the authored ~200 t model).
    const EX_SCALE = 0.7;
    const exA = buildExcavator('EX-01');
    exA.root.scale.setScalar(EX_SCALE);
    const ex1x = lp.x + right.x * 11 * EX_SCALE;
    const ex1z = lp.z + right.z * 11 * EX_SCALE;
    snapToGround(exA.root, ex1x, ex1z, 3.8 * EX_SCALE, 2.9 * EX_SCALE);
    exA.dumpYaw = Math.atan2(-(lp.z - ex1z), lp.x - ex1x);
    exA.digYaw = exA.dumpYaw + 1.9;
    exA.period = 15;

    const exB = buildExcavator('EX-02');
    exB.root.scale.setScalar(EX_SCALE);
    const lf = LAYOUT.loadFace;
    snapToGround(exB.root, lf.x - 75, lf.z - 35, 3.8 * EX_SCALE, 2.9 * EX_SCALE);
    exB.dumpYaw = 0.6;
    exB.digYaw = 2.3;
    exB.period = 18;
    exB.phase = 0.4;
    this.excavators.push(exA, exB);
    for (const ex of this.excavators) {
      tagPickable(ex.root, ex.id, 'machine');
      this.root.add(ex.root);
    }

    // ── Dewatering sump + pump line ───────────────────────────
    this.sumpMat = createWaterMaterial({ deep: '#3a3a28', shallow: '#6a6142', scale: 0.25, opacity: 0.94, flow: [0.2, 0.1] });
    this.sumpWater = new THREE.Mesh(new THREE.CircleGeometry(SUMP.r * 0.98, 48), this.sumpMat);
    this.sumpWater.rotation.x = -Math.PI / 2;
    this.sumpWater.position.set(SUMP.x, SUMP.y - SUMP.depth, SUMP.z);
    this.sumpWater.userData.noXray = true;
    tagPickable(this.sumpWater, 'SUMP-01', 'machine');
    this.root.add(this.sumpWater);

    const pump = new THREE.Group();
    pump.add(box(3.6, 0.3, 2.0, m.steelDark, 0, 0.15, 0));
    pump.add(box(2.4, 1.4, 1.6, m.orange, -0.3, 1.0, 0));
    pump.add(cyl(0.35, 0.35, 1.2, m.steel, 12, 1.3, 0.9, 0));
    const pumpX = SUMP.x + SUMP.r + 3;
    snapToGround(pump, pumpX, SUMP.z, 1.8, 1.0);
    tagPickable(pump, 'SUMP-01', 'machine');
    this.root.add(pump);
    // HDPE discharge line across the floor and up the south highwall, resting on the benches.
    const pipePts: THREE.Vector3[] = [];
    const inward = LAYOUT.wall.inward;
    const run = pitInset(SUMP.x, SUMP.z) + 25;
    for (let i = 0; i <= 240; i++) {
      const t = i / 240;
      const x = pumpX + 2 - inward.x * run * t;
      const z = SUMP.z + 3 - inward.z * run * t;
      pipePts.push(new THREE.Vector3(x, heightAt(x, z) + 0.32, z));
    }
    const pipe = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pipePts), 480, 0.3, 8), m.rubber);
    this.root.add(pipe);

    // ── Slope stability radar on the south crest ─────────────
    const radar = new THREE.Group();
    radar.add(box(5.5, 1.1, 2.4, m.tankWhite, 0, 1.2, 0));
    radar.add(box(2.6, 0.2, 2.4, m.steelDark, 3.4, 0.7, 0));
    for (const sx of [-1.5, 1.5]) {
      const w = mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 12), m.rubber);
      w.rotation.x = Math.PI / 2;
      w.position.set(sx, 0.45, 1.25);
      radar.add(w);
      const w2 = w.clone();
      w2.position.z = -1.25;
      radar.add(w2);
    }
    radar.add(cyl(0.25, 0.3, 3.2, m.galv, 10, 0, 3.3, 0));
    radar.add(box(1.8, 0.8, 1.2, m.steel, -1.4, 2.2, 0)); // solar/battery box
    radar.add(box(2.6, 0.06, 1.6, m.glass, -1.4, 3.0, 0)); // solar panel
    this.radarHead = new THREE.Group();
    this.radarHead.position.y = 5.1;
    this.radarHead.userData.dynamic = true;
    const dish = mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.3, 24), m.camHousing);
    dish.rotation.z = Math.PI / 2;
    dish.position.x = 0.4;
    this.radarHead.add(dish, box(0.8, 0.8, 0.8, m.steelDark));
    radar.add(this.radarHead);
    // Faces the monitored highwall section (mid-height of the bench stack).
    const wallMid = LAYOUT.wall.crest.clone().addScaledVector(inward, PIT.pitch * PIT.benches * 0.5);
    const radarDir = Math.atan2(-(wallMid.z - LAYOUT.radar.z), wallMid.x - LAYOUT.radar.x);
    const wallRange = Math.hypot(wallMid.x - LAYOUT.radar.x, wallMid.z - LAYOUT.radar.z);
    radar.rotation.y = radarDir;
    snapToGround(radar, LAYOUT.radar.x, LAYOUT.radar.z, 3, 1.4);
    tagPickable(radar, 'RAD-01', 'machine');
    this.root.add(radar);

    // Sweeping radar scan fan (visual only)
    this.radarBeamMat = new THREE.MeshBasicMaterial({
      color: '#33d1ff',
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beamGeo = new THREE.ConeGeometry(wallRange * 0.12, wallRange, 3, 1, true);
    beamGeo.translate(0, -wallRange / 2, 0);
    beamGeo.rotateZ(Math.PI / 2);
    beamGeo.scale(1, 0.15, 1);
    this.radarBeam = new THREE.Mesh(beamGeo, this.radarBeamMat);
    this.radarBeam.userData.noXray = true;
    this.radarBeam.userData.noPick = true;
    this.radarHead.add(this.radarBeam);

    // Highwall deformation overlay (visible when radar alarms): a 220 m stretch
    // of the monitored wall, from just below the crest to the bench toe.
    const wallGeo = new THREE.PlaneGeometry(220, 40, 88, 48);
    const wp = wallGeo.attributes.position as THREE.BufferAttribute;
    const W = LAYOUT.wall;
    for (let i = 0; i < wp.count; i++) {
      const lx = wp.getX(i);
      const d = 20 + ((wp.getY(i) + 20) / 40) * (PIT.pitch * PIT.benches - 30);
      const x = W.crest.x + W.along.x * lx + W.inward.x * d;
      const z = W.crest.z + W.along.z * lx + W.inward.z * d;
      wp.setXYZ(i, x, heightAt(x, z) + 0.35, z);
    }
    wallGeo.computeVertexNormals();
    this.wallOverlay = new THREE.Mesh(
      wallGeo,
      new THREE.MeshBasicMaterial({ color: '#ff3b30', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.wallOverlay.userData.noXray = true;
    this.wallOverlay.userData.noPick = true;
    this.root.add(this.wallOverlay);

    // ── Lighting towers & ground crew ────────────────────────
    this.root.add(buildLightTower(lf.x + 16, lf.z + 30, 0.6));
    this.root.add(buildLightTower(lf.x - 40, lf.z - 6, -0.4));
    this.root.add(buildLightTower(LAYOUT.rampFoot.x + 20, LAYOUT.rampFoot.z - 25, 1.4));
    const crew: [number, number, boolean][] = [
      [lf.x - 22, lf.z + 26, true],
      [lf.x - 25, lf.z + 28, true],
      [lf.x + 32, lf.z - 20, true],
    ];
    for (const [x, z, ok] of crew) {
      const w = buildWorker(ok);
      w.rotation.y = x * 0.3;
      snapToGround(w, x, z);
      this.root.add(w);
    }

    const label = makeLabel(ZONE_LABELS.pit, { px: 1.15 });
    label.position.set(LAYOUT.pitCenter.x, PIT.crestY + 70, LAYOUT.pitCenter.z);
    label.userData.flyTo = { preset: 'pit' };
    this.root.add(label);
  }

  update(dt: number, ctx: ZoneContext) {
    const plant = ctx.stream.plant;
    for (const ex of this.excavators) {
      ex.phase = (ex.phase + dt / ex.period) % 1;
      const p = ex.phase;
      let yaw: number;
      let boom: number;
      let stick: number;
      let bucket: number;
      if (p < 0.35) {
        // dig: boom lowers, stick crowds in, bucket curls
        const t = ease(p / 0.35);
        yaw = ex.digYaw;
        boom = THREE.MathUtils.lerp(0.25, -0.35, Math.sin(t * Math.PI));
        stick = THREE.MathUtils.lerp(-0.5, -1.9, t);
        bucket = THREE.MathUtils.lerp(-0.2, -1.6, t);
      } else if (p < 0.55) {
        const t = ease((p - 0.35) / 0.2);
        yaw = THREE.MathUtils.lerp(ex.digYaw, ex.dumpYaw, t);
        boom = THREE.MathUtils.lerp(0.25, 0.55, t);
        stick = -1.9 + t * 0.6;
        bucket = -1.6;
      } else if (p < 0.72) {
        const t = (p - 0.55) / 0.17;
        yaw = ex.dumpYaw;
        boom = 0.55;
        stick = -1.3 + Math.sin(t * Math.PI) * 0.3;
        bucket = THREE.MathUtils.lerp(-1.6, 0.6, Math.min(1, t * 1.8));
      } else {
        const t = ease((p - 0.72) / 0.28);
        yaw = THREE.MathUtils.lerp(ex.dumpYaw, ex.digYaw, t);
        boom = THREE.MathUtils.lerp(0.55, 0.25, t);
        stick = THREE.MathUtils.lerp(-1.3, -0.5, t);
        bucket = THREE.MathUtils.lerp(0.6, -0.2, t);
      }
      ex.upper.rotation.y = yaw - ex.root.rotation.y;
      ex.boom.rotation.z = boom;
      ex.stick.rotation.z = stick;
      ex.bucket.rotation.z = bucket;
    }

    // Sump level drives the water plane height (bowl depth 3.2 m).
    const floor = SUMP.y - SUMP.depth;
    this.sumpWater.position.y = floor + 0.15 + plant.sumpLevel * (SUMP.depth - 0.4);
    this.sumpMat.uniforms.uTime.value = ctx.t;

    // Radar sweep & alarm overlay
    this.radarHead.rotation.y = Math.sin(ctx.t * 0.35) * 0.45;
    const alarm = plant.radarDisp > 6;
    this.radarBeamMat.color.set(alarm ? '#ff3b30' : '#33d1ff');
    this.radarBeamMat.opacity = alarm ? 0.16 + Math.sin(ctx.wall * 6) * 0.06 : 0.08;
    const wm = this.wallOverlay.material as THREE.MeshBasicMaterial;
    wm.opacity = alarm ? 0.22 + Math.sin(ctx.wall * 5) * 0.12 : Math.max(0, wm.opacity - dt);
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const ex = this.excavators.find((e) => e.id === id);
    if (ex) {
      out.copy(ex.root.position);
      return true;
    }
    if (id === 'RAD-01') {
      out.set(LAYOUT.radar.x, heightAt(LAYOUT.radar.x, LAYOUT.radar.z), LAYOUT.radar.z);
      return true;
    }
    if (id === 'SUMP-01') {
      out.copy(this.sumpWater.position);
      return true;
    }
    return false;
  }
}
