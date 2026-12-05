import * as THREE from 'three';
import type { Zone, ZoneContext } from '../core/zone';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, mesh, snapToGround, strut, tagPickable } from '../core/builders';
import { buildConveyor, type Conveyor } from '../core/conveyor';
import { Stockpile } from '../core/stockpile';
import { buildContainerHut, buildStair, buildWorker } from '../core/props';
import { createWaterMaterial } from '../core/water';
import { heightAt } from '../terrain/heightfield';
import { DUMP_POSE, LAYOUT, ZONE_LABELS } from '../../data/siteLayout';
import type { MockTelemetryStream } from '../../data/mockTelemetryStream';

/**
 * Coal Preparation Plant. Each sub-assembly is its own group with an exploded
 * offset so the "Exploded Plant View" can separate them smoothly with leader
 * lines and callouts, then reassemble them in place.
 */

interface Assembly {
  id: string;
  label: string;
  group: THREE.Group;
  home: THREE.Vector3;
  offset: THREE.Vector3;
  callout: THREE.Sprite;
  leader: THREE.Line;
}

/** Open steel frame structure (columns, beams, bracing, floors). */
function steelFrame(w: number, h: number, d: number, levels: number[], m = materials()) {
  const g = new THREE.Group();
  const cols: [number, number][] = [];
  for (const x of [-w / 2, 0, w / 2]) for (const z of [-d / 2, d / 2]) cols.push([x, z]);
  for (const [x, z] of cols) {
    g.add(box(0.5, h + 0.6, 0.5, m.steel, x, h / 2 - 0.3, z)); // embedded 0.6 m
    g.add(box(1.1, 0.5, 1.1, m.concrete, x, 0.05, z));
  }
  for (const y of levels) {
    g.add(box(w + 0.4, 0.3, 0.35, m.steel, 0, y, -d / 2));
    g.add(box(w + 0.4, 0.3, 0.35, m.steel, 0, y, d / 2));
    g.add(box(0.35, 0.3, d, m.steel, -w / 2, y, 0));
    g.add(box(0.35, 0.3, d, m.steel, w / 2, y, 0));
    g.add(box(w, 0.08, d, m.galv, 0, y + 0.18, 0));
    g.add(box(w + 0.3, 0.06, 0.06, m.orange, 0, y + 1.2, d / 2 + 0.1));
  }
  for (let i = 0; i < levels.length; i++) {
    const y0 = i === 0 ? 0 : levels[i - 1];
    const y1 = levels[i];
    for (const z of [-d / 2, d / 2]) {
      g.add(strut(new THREE.Vector3(-w / 2, y0, z), new THREE.Vector3(0, y1, z), 0.1, m.steel, 4));
      g.add(strut(new THREE.Vector3(w / 2, y0, z), new THREE.Vector3(0, y1, z), 0.1, m.steel, 4));
    }
  }
  return g;
}

export class ProcessingPlantZone implements Zone {
  readonly name = 'plant';
  readonly root = new THREE.Group();
  readonly stockpiles: Stockpile[] = [];
  private assemblies: Assembly[] = [];
  private conveyors: Conveyor[] = [];
  private crusherDrum!: THREE.Group;
  private screens: THREE.Group[] = [];
  private rake!: THREE.Group;
  private thickWaterMat: THREE.ShaderMaterial;
  private chute!: THREE.Mesh;
  private chuteMat: THREE.MeshStandardMaterial;
  private explode = 0;

  constructor(stream: MockTelemetryStream) {
    this.root.name = 'ProcessingPlantZone';
    const m = materials();
    this.chuteMat = m.steel.clone();
    this.thickWaterMat = createWaterMaterial({ deep: '#3b4a45', shallow: '#6f7d6c', scale: 0.2, flow: [0.05, 0.05] });

    this.buildHopper();
    this.buildCrusher();
    this.buildScreens();
    this.buildDmc();
    this.buildThickener();

    const L = LAYOUT;
    // Inclined belt conveyors between sub-assemblies.
    const cv01 = buildConveyor('CV-01', new THREE.Vector3(L.crusher.x + 7, 2.2, L.crusher.z), new THREE.Vector3(L.screens.x - 7.5, 17.2, L.screens.z));
    const cv02 = buildConveyor(
      'CV-02',
      new THREE.Vector3(L.chuteCV02.x + 1.5, 15.6, L.chuteCV02.z),
      new THREE.Vector3(L.cleanStockpile.x - 1, 20.5, L.cleanStockpile.z),
      { supportSpacing: 12 },
    );
    this.conveyors.push(cv01, cv02);
    this.addAssembly('CV-01', 'CV-01 · Inclined Feed Conveyor', cv01.group, new THREE.Vector3(0, 30, -20));
    this.addAssembly('CV-02', 'CV-02 · Clean Coal Stacker', cv02.group, new THREE.Vector3(0, 26, -26));

    // Stockpiles (ROM + clean coal) from telemetry definitions.
    for (const id of ['SP-ROM', 'SP-CLN']) {
      const st = stream.stockpiles.find((s) => s.id === id)!;
      const sp = new Stockpile(st, stream);
      this.stockpiles.push(sp);
      this.root.add(sp.mesh);
    }

    // Plant control room + MCC building
    const cr = buildContainerHut(14, 7, m.cladding);
    cr.rotation.y = Math.PI;
    snapToGround(cr, L.controlRoom.x, L.controlRoom.z, 7.5, 4);
    this.root.add(cr);
    const mcc = buildContainerHut(10, 5, m.tankWhite);
    snapToGround(mcc, L.mcc.x, L.mcc.z, 5.5, 3);
    this.root.add(mcc);

    // Crew around the hopper (one non-compliant for the PPE analytics demo)
    const crew: [number, number, boolean][] = [
      [L.hopper.x - 9, L.hopper.z + 9, true],
      [L.hopper.x - 6, L.hopper.z + 11, false],
      [L.screens.x - 3, L.screens.z + 12, true],
    ];
    for (const [x, z, ok] of crew) {
      const w = buildWorker(ok);
      if (!ok) {
        // The PPE-violation worker: its own batch so the alert can light just him.
        w.userData.alertId = 'WK-PPE';
        w.userData.dynamic = true;
      }
      w.rotation.y = x;
      snapToGround(w, x, z);
      this.root.add(w);
    }

    const label = makeLabel(ZONE_LABELS.plant, { px: 1.15 });
    label.position.set(L.plantOrigin.x + 120, 46, L.plantOrigin.z - 8);
    label.userData.flyTo = { preset: 'plant' };
    this.root.add(label);
  }

  private addAssembly(id: string, labelText: string, group: THREE.Group, offset: THREE.Vector3) {
    const home = group.position.clone();
    const callout = makeLabel(labelText, { px: 1, color: '#33d1ff' });
    callout.visible = false;
    callout.userData.flyTo = { entity: id, kind: 'machine' };
    const box3 = new THREE.Box3().setFromObject(group);
    const top = new THREE.Vector3();
    box3.getCenter(top);
    top.y = box3.max.y + 4;
    callout.position.copy(top).sub(group.position);
    group.add(callout);
    const leaderGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const leader = new THREE.Line(leaderGeo, new THREE.LineDashedMaterial({ color: '#33d1ff', dashSize: 1.5, gapSize: 1, transparent: true, opacity: 0.8 }));
    leader.visible = false;
    leader.userData.noXray = true;
    leader.userData.noPick = true;
    leader.frustumCulled = false;
    this.root.add(leader);
    group.userData.dynamic = true;
    group.userData.assemblyCentre = top.clone().setY((box3.min.y + box3.max.y) / 2);
    this.root.add(group);
    this.assemblies.push({ id, label: labelText, group, home, offset, callout, leader });
  }

  private buildHopper() {
    const m = materials();
    const L = LAYOUT;
    const g = new THREE.Group();
    // Open side (+z) faces the truck dump pose; dump wall behind.
    g.rotation.y = Math.atan2(DUMP_POSE.pos.x - L.hopper.x, DUMP_POSE.pos.z - L.hopper.z);
    // Concrete dump wall + pocket
    g.add(box(14, 3.0, 2.0, m.concrete, 0, 1.3, -7));
    g.add(box(2.0, 3.0, 12, m.concrete, -7, 1.3, -1));
    g.add(box(2.0, 3.0, 12, m.concrete, 7, 1.3, -1));
    // Steel hopper (inverted pyramid frustum)
    const hop = mesh(new THREE.CylinderGeometry(7.6, 2.4, 5.2, 4, 1, true), m.rust);
    (hop.material as THREE.Material).side = THREE.DoubleSide;
    hop.rotation.y = Math.PI / 4;
    hop.position.y = 2.6;
    g.add(hop);
    const coal = mesh(new THREE.CylinderGeometry(4.8, 2.0, 0.4, 4), m.coal);
    coal.rotation.y = Math.PI / 4;
    coal.position.y = 2.1;
    g.add(coal);
    for (const [x, z] of [
      [-4, -4],
      [4, -4],
      [-4, 4],
      [4, 4],
    ])
      g.add(box(0.6, 5.6, 0.6, m.steel, x, 2.2, z));
    // Rock-breaker boom on the wall
    g.add(cyl(0.6, 0.8, 1.6, m.yellow, 10, 6, 3.6, -7));
    g.add(strut(new THREE.Vector3(6, 4.2, -7), new THREE.Vector3(2, 6.5, -3), 0.3, m.yellow));
    snapToGround(g, L.hopper.x, L.hopper.z, 8, 8);
    tagPickable(g, 'HP-01', 'machine');
    this.addAssembly('HP-01', 'HP-01 · ROM Receiving Hopper', g, new THREE.Vector3(-14, 18, 18));
    // Apron feeder from hopper discharge up to the crusher feed chute.
    const hy = heightAt(L.hopper.x, L.hopper.z);
    const af = buildConveyor(
      'HP-01',
      new THREE.Vector3(L.hopper.x, hy + 1.6, L.hopper.z),
      new THREE.Vector3(L.crusher.x - 6, heightAt(L.crusher.x, L.crusher.z) + 9.5, L.crusher.z),
      { width: 2.0, supportSpacing: 9 },
    );
    this.conveyors.push(af);
    this.addAssembly('AF-01', 'AF-01 · Apron Feeder', af.group, new THREE.Vector3(-7, 23, 17));
  }

  private buildCrusher() {
    const m = materials();
    const L = LAYOUT;
    const g = new THREE.Group();
    g.add(box(14, 1.0, 8, m.concrete, 0, 0.2, 0));
    for (const x of [-5.5, 5.5]) for (const z of [-3, 3]) g.add(box(0.8, 4.2, 0.8, m.steel, x, 2.4, z));
    g.add(box(12, 0.5, 7, m.steel, 0, 4.3, 0));
    this.crusherDrum = new THREE.Group();
    this.crusherDrum.position.set(0, 7.6, 0);
    this.crusherDrum.userData.dynamic = true;
    const drum = mesh(new THREE.CylinderGeometry(3.1, 3.1, 10.5, 24, 1, true), m.steelDark);
    drum.rotation.z = Math.PI / 2;
    (drum.material as THREE.Material).side = THREE.DoubleSide;
    this.crusherDrum.add(drum);
    for (let i = 0; i < 8; i++) {
      const rib = box(10.6, 0.25, 0.4, m.rust);
      const a = (i / 8) * Math.PI * 2;
      rib.position.set(0, Math.cos(a) * 3.15, Math.sin(a) * 3.15);
      rib.rotation.x = -a;
      this.crusherDrum.add(rib);
    }
    for (const x of [-5.4, 5.4]) {
      const ring = mesh(new THREE.TorusGeometry(3.25, 0.25, 8, 32), m.steel);
      ring.rotation.y = Math.PI / 2;
      ring.position.x = x;
      this.crusherDrum.add(ring);
    }
    g.add(this.crusherDrum);
    g.add(box(3.2, 2.4, 2.6, m.cladding, -5.5, 5.8, -5.2)); // motor
    g.add(box(2.0, 2.0, 2.0, m.yellowDirty, -3.0, 5.8, -5.2)); // gearbox
    g.add(box(4.0, 4.0, 4.5, m.rust, 6.8, 6.2, 0)); // discharge hood
    snapToGround(g, L.crusher.x, L.crusher.z, 7, 4);
    tagPickable(g, 'CR-01', 'machine');
    this.addAssembly('CR-01', 'CR-01 · Rotary Breaker', g, new THREE.Vector3(0, 28, 16));
  }

  private buildScreens() {
    const m = materials();
    const L = LAYOUT;
    const g = steelFrame(15, 18, 13, [6, 12, 18]);
    // Cladded roof + upper walls
    g.add(box(16, 0.4, 14, m.cladding, 0, 23.5, 0));
    g.add(box(16, 5.2, 0.2, m.cladding, 0, 21, -6.6));
    for (let i = 0; i < 2; i++) {
      const s = new THREE.Group();
      s.position.set(0, 13.6, i === 0 ? -3 : 3);
      s.rotation.z = -0.22;
      s.userData.dynamic = true;
      s.add(box(9, 1.3, 3.4, m.yellow, 0, 0, 0));
      s.add(box(9.1, 0.15, 3.2, m.steelDark, 0, 0.8, 0));
      s.add(box(8.6, 0.15, 3.0, m.coal, 0, 0.4, 0));
      for (const x of [-3.5, 3.5]) s.add(cyl(0.3, 0.3, 0.6, m.steel, 8, x, -0.9, 0));
      g.add(s);
      this.screens.push(s);
    }
    // Undersize bins on lower level
    g.add(box(10, 4.5, 10, m.rust, 0, 8.4, 0));
    const stair = buildStair(6, 5);
    stair.position.set(7.8, 0, 7.2);
    g.add(stair);
    snapToGround(g, L.screens.x, L.screens.z, 8, 7);
    tagPickable(g, 'SC-01', 'machine');
    this.addAssembly('SC-01', 'SC-01/02 · Vibrating Sizing Screens', g, new THREE.Vector3(0, 34, 22));
  }

  private buildDmc() {
    const m = materials();
    const L = LAYOUT;
    const g = steelFrame(13, 20, 12, [7, 14, 20]);
    g.add(box(14, 0.4, 13, m.cladding, 0, 24.5, 0));
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Group();
      c.position.set(-3.5 + i * 3.5, 16.5, 0);
      c.rotation.z = 0.18;
      c.add(cyl(0.95, 0.95, 2.4, m.tankWhite, 18, 0, 1.2, 0));
      c.add(cyl(0.95, 0.2, 4.0, m.tankWhite, 18, 0, -1.8, 0));
      c.add(cyl(0.3, 0.3, 1.6, m.steel, 8, 0.9, 1.8, 0).rotateZ(Math.PI / 2));
      g.add(c);
    }
    // Medium sump tanks + magnetic separators
    for (const z of [-3.2, 3.2]) g.add(cyl(2.2, 2.2, 5.5, m.tankWhite, 24, -2.5, 2.75, z));
    g.add(box(4.5, 1.8, 3, m.cladding, 3.5, 7.9, -2));
    g.add(cyl(0.45, 0.45, 9, m.steel, 10, 4.5, 10, 4.5));
    // Transfer chute feeding CV-02 (turns red when blocked)
    this.chute = mesh(new THREE.BoxGeometry(2.6, 4.2, 2.8), this.chuteMat);
    this.chute.userData.noBake = true;
    const local = new THREE.Vector3(L.chuteCV02.x - L.dmc.x, L.chuteCV02.y + 1, L.chuteCV02.z - L.dmc.z);
    this.chute.position.copy(local);
    g.add(this.chute);
    g.add(box(1.8, 0.4, 1.8, m.steel, local.x, local.y - 2.3, local.z));
    snapToGround(g, L.dmc.x, L.dmc.z, 7, 6.5);
    tagPickable(g, 'DMC-01', 'machine');
    tagPickable(this.chute, 'CV-02', 'machine');
    this.addAssembly('DMC-01', 'DMC-01 · Dense-Medium Cyclones', g, new THREE.Vector3(0, 30, -4));
  }

  private buildThickener() {
    const m = materials();
    const L = LAYOUT;
    const g = new THREE.Group();
    const r = 14;
    g.add(mesh(new THREE.CylinderGeometry(r, r, 4.6, 64, 1, true), m.concrete).translateY(1.8));
    g.add(cyl(r + 0.6, r + 0.6, 0.5, m.concrete, 64, 0, -0.3, 0));
    const water = new THREE.Mesh(new THREE.CircleGeometry(r - 0.2, 64), this.thickWaterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 3.6;
    water.userData.noXray = true;
    g.add(water);
    // Launder ring
    g.add(
      mesh(new THREE.TorusGeometry(r - 0.4, 0.3, 6, 64), m.galv)
        .rotateX(Math.PI / 2)
        .translateZ(-4.0),
    );
    // Bridge to centre drive + rotating rake arms
    g.add(box(r, 0.6, 1.6, m.steel, r / 2, 4.8, 0));
    g.add(box(r, 0.05, 0.05, m.orange, r / 2, 5.9, 0.8));
    g.add(cyl(1.4, 1.4, 1.8, m.cladding, 16, 0, 5.4, 0));
    this.rake = new THREE.Group();
    this.rake.position.y = 3.2;
    this.rake.userData.dynamic = true;
    this.rake.add(box(r * 2 - 1.5, 0.25, 0.4, m.steelDark));
    this.rake.add(box(0.4, 0.25, r * 2 - 1.5, m.steelDark));
    g.add(this.rake);
    snapToGround(g, L.thickener.x, L.thickener.z, r, r);
    // Overflow pipe back to the DMC
    const p0 = new THREE.Vector3(L.thickener.x - 6, 0, L.thickener.z - r);
    const p1 = new THREE.Vector3(L.dmc.x, 0, L.dmc.z + 7);
    const pts = [0, 0.33, 0.66, 1].map((t) => {
      const v = p0.clone().lerp(p1, t);
      v.y = heightAt(v.x, v.z) + 0.6;
      return v;
    });
    this.root.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.35, 8), m.steel));
    tagPickable(g, 'TH-01', 'machine');
    this.addAssembly('TH-01', 'TH-01 · Thickener Ø28 m', g, new THREE.Vector3(0, 14, 24));
  }

  setExploded(f: number) {
    this.explode = f;
  }

  setThermal(on: boolean) {
    for (const s of this.stockpiles) s.setThermal(on);
  }

  update(dt: number, ctx: ZoneContext) {
    const p = ctx.stream.plant;
    const e = this.explode;
    const ease = e * e * (3 - 2 * e);
    for (const a of this.assemblies) {
      a.group.position.copy(a.home).addScaledVector(a.offset, ease);
      a.callout.visible = e > 0.05;
      (a.callout.material as THREE.SpriteMaterial).opacity = Math.min(1, e * 1.5);
      a.leader.visible = e > 0.05;
      if (a.leader.visible) {
        const c = a.group.userData.assemblyCentre as THREE.Vector3;
        const from = c.clone();
        const to = from.clone().addScaledVector(a.offset, ease);
        const pos = a.leader.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, from.x, from.y, from.z);
        pos.setXYZ(1, to.x, to.y, to.z);
        pos.needsUpdate = true;
        a.leader.computeLineDistances();
      }
    }

    for (const c of this.conveyors) {
      if (c.id === 'CV-02') c.speed = p.chuteBlocked ? 0 : (p.cv['CV-02'] / 1050) * 4.2;
      else c.speed = (p.cv['CV-01'] / 1500) * (c.id === 'HP-01' ? 1.2 : 4.2);
    }
    for (const c of this.conveyors) c.update(dt);
    this.crusherDrum.rotation.x += dt * (p.crusherAmps / 210) * 1.2;
    this.screens.forEach((s, i) => {
      s.position.x = Math.sin(ctx.t * 48 + i) * 0.04 * (p.screenVib / 4.6);
      s.position.y = 13.6 + Math.cos(ctx.t * 48 + i) * 0.03;
    });
    this.rake.rotation.y += dt * 0.08;
    this.thickWaterMat.uniforms.uTime.value = ctx.t;
    const blocked = p.chuteBlocked;
    this.chuteMat.emissive.set(blocked ? '#ff2a1a' : '#000000');
    this.chuteMat.emissiveIntensity = blocked ? 0.6 + Math.sin(ctx.wall * 6) * 0.4 : 0;
    for (const s of this.stockpiles) s.update(ctx.wall);
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const a = this.assemblies.find((x) => x.id === id);
    if (a) {
      out.copy(a.group.position);
      return true;
    }
    const s = this.stockpiles.find((x) => x.state.id === id);
    if (s) {
      out.copy(s.state.center);
      return true;
    }
    return false;
  }
}
