import * as THREE from 'three';
import type { Zone, ZoneContext } from '../core/zone';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, mesh, snapToGround, strut, tagPickable, updateLabel } from '../core/builders';
import { buildConveyor, type Conveyor } from '../core/conveyor';
import { Stockpile } from '../core/stockpile';
import { createWaterMaterial } from '../core/water';
import { buildContainerHut, buildLightTower } from '../core/props';
import { heightAt, SEA_Y } from '../terrain/heightfield';
import { SITE_POINTS } from '../../data/sitePoints';
import { SITE_BOUNDS } from '../terrain/siteData';
import { JETTY, LAYOUT, PORT_PAD, ZONE_LABELS } from '../../data/siteLayout';
import type { BargeView as BargeData, SceneData } from '../../twin/sceneData';
import { twin } from '../../twin/platform';
import { BARGE_L, BERTH as BERTH_AT, bargeStart, MOORING as MOORING_AT, portYawOfHeading, sceneToPort, stepBarge, stepTug, tugStart, type BargeStatus, type Mover } from '../../demo/port';

/**
 * Bunati port: the sea, the North Stockpile on the hauling road, the port
 * stockyard (fed by the CHR-1 coal tippers), conveyor CV-04 from the reclaim
 * to the shore transfer tower and out along the jetty trestle, a travelling
 * luffing shiploader with slew/luff trimming motion and a live coal stream,
 * two barges whose draft and trim follow loading telemetry, and a harbour tug.
 *
 * The jetty is built in its own frame (`jetty` group): local +x runs out along
 * the trestle, the shiploader sits at the local origin, water at JETTY.waterY.
 */

const DECK_Y = JETTY.deckY;
const WATER_Y = JETTY.waterY;
// Jetty-local positions (relative to the shiploader).
const BERTH = new THREE.Vector3(BERTH_AT.x, 0, BERTH_AT.z);
const MOORING = new THREE.Vector3(MOORING_AT.x, 0, MOORING_AT.z);
const BARGE_B = 22;
const HULL_H = 5.6;

interface BargeView {
  state: BargeData;
  group: THREE.Group;
  load: THREE.Mesh;
  label: THREE.Sprite;
  labelTimer: number;
  x: number;
  z: number;
  /** Where the barge would be without GNSS readings (the demo's own motion). */
  own: Mover;
}

/** Jetty-local position and heading from an object's GNSS readings, if it has any. */
function gnssAt(id: string) {
  const o = twin.get(id);
  const p = o?.props.position as number[] | undefined;
  if (!Array.isArray(p) || p.length < 3) return undefined;
  const h = o!.props.heading;
  return { ...sceneToPort(p[0], p[2]), yaw: typeof h === 'number' ? portYawOfHeading(h) : undefined };
}

function hullGeometry() {
  // Raked bow/stern barge hull: extruded side profile.
  const s = new THREE.Shape();
  const hl = BARGE_L / 2;
  s.moveTo(-hl + 6, 0);
  s.lineTo(hl - 6, 0);
  s.lineTo(hl, HULL_H);
  s.lineTo(-hl, HULL_H);
  s.lineTo(-hl + 6, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: BARGE_B, bevelEnabled: false });
  g.translate(0, 0, -BARGE_B / 2);
  g.rotateY(Math.PI / 2); // length along world Z
  return g;
}

export class BargePortZone implements Zone {
  readonly name = 'port';
  readonly root = new THREE.Group();
  readonly stockpiles: Stockpile[] = [];
  private northLabel?: THREE.Sprite;
  private conveyors: Conveyor[] = [];
  private sea: THREE.Mesh;
  private seaSite: THREE.Mesh;
  private seaMat: THREE.ShaderMaterial;

  /** Full sea with the environment, site waters only without it; none under X-ray (the ground is see-through). */
  setSea(environment: boolean, xray: boolean) {
    this.sea.visible = environment && !xray;
    this.seaSite.visible = !environment && !xray;
  }
  /** Jetty frame: local +x along the trestle, origin at the shiploader. */
  private jetty = new THREE.Group();
  private barges: BargeView[] = [];
  private slew!: THREE.Group;
  private luff!: THREE.Group;
  private chuteTip = new THREE.Object3D();
  private stream: THREE.InstancedMesh;
  private streamOffsets: Float32Array;
  private tug!: THREE.Group;
  private tugOwn = tugStart();
  private tmp = new THREE.Vector3();

  constructor(private telemetry: SceneData) {
    this.root.name = 'BargePortZone';
    const m = materials();

    // ── Sea: one plane at sea level under the whole streamed ground; land hides it.
    this.seaMat = createWaterMaterial({ deep: '#2f5a63', shallow: '#6d8f86', flow: [0.25, 0.35], scale: 0.03, opacity: 0.93 });
    // The pit floor lies below sea level, so the plane has a hole over it.
    const xs = SITE_POINTS.pit.map((p) => p.x);
    const zs = SITE_POINTS.pit.map((p) => p.z);
    const [hx0, hx1, hz0, hz1] = [Math.min(...xs) - 200, Math.max(...xs) + 200, Math.min(...zs) - 200, Math.max(...zs) + 200];
    // Shape space (x, -z): rotateX(-π/2) maps it back onto the ground plane.
    const R = 120000;
    const shape = new THREE.Shape(
      [new THREE.Vector2(-R, -R), new THREE.Vector2(R, -R), new THREE.Vector2(R, R), new THREE.Vector2(-R, R)].map((v) => v.add(new THREE.Vector2(1000, -6600))),
    );
    shape.holes.push(new THREE.Path([new THREE.Vector2(hx0, -hz0), new THREE.Vector2(hx0, -hz1), new THREE.Vector2(hx1, -hz1), new THREE.Vector2(hx1, -hz0)]));
    this.sea = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), this.seaMat);
    this.sea.position.y = SEA_Y;
    // Coastal flats sit ~2 m above the water, a few depth steps at 30 km: the water yields ties.
    this.seaMat.polygonOffset = true;
    this.seaMat.polygonOffsetUnits = 2;
    this.sea.userData.noXray = true;
    this.sea.userData.noPick = true;
    this.sea.receiveShadow = false;
    this.root.add(this.sea);
    // Site-model sea (environment off): the site's southern waters only, ending at the site boundary.
    const b = SITE_BOUNDS;
    const seaZ0 = 11000;
    this.seaSite = new THREE.Mesh(new THREE.PlaneGeometry(b.maxX - b.minX, b.maxZ - seaZ0).rotateX(-Math.PI / 2), this.seaMat);
    this.seaSite.position.set((b.minX + b.maxX) / 2, SEA_Y, (seaZ0 + b.maxZ) / 2);
    this.seaSite.userData.noXray = true;
    this.seaSite.userData.noPick = true;
    this.seaSite.visible = false;
    this.root.add(this.seaSite);

    // ── Stockpiles: North Stockpile on the hauling road, port stockyard ──
    for (const id of ['SP-NTH', 'SP-PA', 'SP-PB']) {
      const sp = new Stockpile(
        telemetry.stockpiles.find((s) => s.id === id)!,
        telemetry,
      );
      this.stockpiles.push(sp);
      this.root.add(sp.mesh);
    }
    const north = makeLabel(ZONE_LABELS.north, { px: 1.0 });
    const nsp = LAYOUT.northStockpile;
    north.position.set(nsp.x, heightAt(nsp.x, nsp.z) + 32, nsp.z);
    north.userData.flyTo = { entity: 'SP-NTH', kind: 'stockpile' };
    this.root.add(north);
    this.northLabel = north;

    // ── CV-04: reclaim → shore transfer tower → jetty trestle → shiploader ──
    const rc = LAYOUT.reclaim;
    const reclaim = new THREE.Vector3(rc.x, heightAt(rc.x, rc.z) + 2.6, rc.z);
    const tt = LAYOUT.transferTower;
    const ttY = heightAt(tt.x, tt.z);
    const ttTop = new THREE.Vector3(tt.x, ttY + 16, tt.z);
    const cv04a = buildConveyor(
      'CV-04',
      reclaim,
      ttTop
        .clone()
        .add(new THREE.Vector3(0, 1.5, 0))
        .sub(new THREE.Vector3(reclaim.x - tt.x, 0, reclaim.z - tt.z).setLength(3)),
      { supportSpacing: 10 },
    );
    const head = JETTY.toScene(-12, 0, DECK_Y + 7.4);
    const cv04b = buildConveyor('CV-04', ttTop.clone().add(new THREE.Vector3(head.x - tt.x, 0, head.z - tt.z).setLength(3)), head, { supportSpacing: 12 });
    this.conveyors.push(cv04a, cv04b);
    this.root.add(cv04a.group, cv04b.group);
    const reclaimHouse = box(6, 4, 6, m.cladding, 0, 1.8, 0);
    snapToGround(reclaimHouse, reclaim.x, reclaim.z, 3, 3);
    this.root.add(reclaimHouse);
    // Transfer tower: braced steel frame with a clad head house.
    const tower = new THREE.Group();
    for (const [x, z] of [
      [-3, -3],
      [3, -3],
      [-3, 3],
      [3, 3],
    ])
      tower.add(box(0.6, 17, 0.6, m.steel, x, 8.2, z));
    for (const y of [5, 10, 15]) tower.add(box(7, 0.4, 7, m.galv, 0, y, 0));
    tower.add(box(8, 4.5, 8, m.cladding, 0, 18.5, 0));
    tower.add(box(8.3, 0.4, 8.3, m.steelDark, 0, 20.9, 0));
    snapToGround(tower, tt.x, tt.z, 4, 4);
    tagPickable(tower, 'TT-01', 'machine');
    this.root.add(tower);

    this.jetty.position.set(JETTY.end.x, 0, JETTY.end.z);
    this.jetty.rotation.y = JETTY.yaw;
    this.root.add(this.jetty);
    this.buildJetty();
    this.buildShiploader();
    this.buildBarges();
    this.buildTug();

    // Port office, lighting
    const pc = PORT_PAD;
    const office = buildContainerHut(12, 6, m.tankWhite);
    office.rotation.y = Math.PI / 2;
    snapToGround(office, pc.x + pc.rx * 0.72, pc.z - pc.rz * 0.55, 3.5, 6.5);
    this.root.add(office);
    this.root.add(buildLightTower(pc.x - 20, pc.z - pc.rz * 0.8, 0.3));
    this.root.add(buildLightTower(pc.x + pc.rx * 0.55, pc.z + pc.rz * 0.6, -0.3));

    // Coal stream from the shiploader chute into the hold.
    const n = 90;
    this.stream = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.35, 0), m.coal, n);
    this.stream.frustumCulled = false;
    this.stream.userData.noPick = true;
    this.streamOffsets = new Float32Array(n).map(() => Math.random());
    this.root.add(this.stream);

    const label = makeLabel(ZONE_LABELS.port, { px: 1.15 });
    label.position.copy(JETTY.toScene(-JETTY.length * 0.45, -60, DECK_Y + 40));
    label.userData.flyTo = { preset: 'port' };
    this.root.add(label);
  }

  private buildJetty() {
    const m = materials();
    const g = new THREE.Group();
    const x0 = -JETTY.length + 6; // shore end, at the transfer tower
    const xh = -60; // loading head starts here
    const x1 = 12;
    const bedAt = (lx: number, lz: number) => {
      const w = JETTY.toScene(lx, lz);
      return heightAt(w.x, w.z);
    };
    // Trestle: 9 m roadway deck on pile bents; wider loading head.
    const tl = xh - x0;
    g.add(box(tl, 0.8, 9, m.concrete, (x0 + xh) / 2, DECK_Y - 0.4, 3));
    g.add(box(tl, 0.06, 0.06, m.orange, (x0 + xh) / 2, DECK_Y + 1.1, 7.4));
    g.add(box(tl, 0.06, 0.06, m.orange, (x0 + xh) / 2, DECK_Y + 1.1, -1.4));
    for (let x = x0 + 6; x < xh; x += 12) {
      g.add(box(0.6, 0.6, 10, m.concrete, x, DECK_Y - 1.0, 3)); // pile cap
      for (const z of [-1, 7]) {
        const bed = bedAt(x, z);
        if (bed > DECK_Y - 1.5) continue;
        g.add(cyl(0.4, 0.4, DECK_Y - bed + 1.5, m.steelDark, 8, x, (DECK_Y + bed - 1.5) / 2 - 0.5, z));
      }
    }
    const hl = x1 - xh;
    g.add(box(hl, 1.0, 16, m.concrete, (xh + x1) / 2, DECK_Y - 0.5, 0));
    g.add(box(hl, 0.08, 0.08, m.orange, (xh + x1) / 2, DECK_Y + 1.1, 7.9));
    for (let x = xh + 4; x <= x1; x += 7) {
      for (const z of [-6.5, 6.5]) {
        const bed = bedAt(x, z);
        if (bed > DECK_Y - 1.5) continue;
        g.add(cyl(0.45, 0.45, DECK_Y - bed + 1.5, m.steelDark, 10, x, (DECK_Y + bed - 1.5) / 2 - 0.5, z));
      }
    }
    // Rails for the travelling shiploader
    for (const z of [-5, 5]) g.add(box(hl - 6, 0.2, 0.3, m.steel, (xh + x1) / 2 + 3, DECK_Y + 0.1, z));
    // Fenders + mooring dolphins on the berth face
    for (let z = BERTH.z - 36; z <= BERTH.z + 36; z += 18) {
      const bed = bedAt(BERTH.x - BARGE_B / 2 - 3, z);
      const d = cyl(1.4, 1.4, DECK_Y - bed + 1, m.concrete, 14, BERTH.x - BARGE_B / 2 - 3, (DECK_Y + bed) / 2 + 0.5, z);
      g.add(d);
      g.add(box(0.6, 3, 2.4, m.rubber, BERTH.x - BARGE_B / 2 - 1.6, DECK_Y - 1.2, z));
    }
    // Walkway from jetty head to dolphins
    g.add(box(BERTH.x - BARGE_B / 2 - 3 - x1 + 2, 0.15, 1.4, m.galv, (x1 + BERTH.x - BARGE_B / 2 - 3) / 2, DECK_Y + 0.2, BERTH.z));
    g.userData.grounded = { halfW: 0, halfD: 0, embed: true, skip: true };
    tagPickable(g, 'JT-01', 'machine');
    this.jetty.add(g);
  }

  private buildShiploader() {
    const m = materials();
    const g = new THREE.Group();
    g.position.set(0, DECK_Y, 0);
    // Travelling portal on rails
    for (const z of [-5, 5]) {
      g.add(box(8, 1.0, 1.4, m.yellowDirty, 0, 0.5, z));
      g.add(strut(new THREE.Vector3(-3.5, 1, z), new THREE.Vector3(0, 10, z * 0.4), 0.45, m.yellow));
      g.add(strut(new THREE.Vector3(3.5, 1, z), new THREE.Vector3(0, 10, z * 0.4), 0.45, m.yellow));
    }
    g.add(box(4.5, 1.2, 6, m.yellow, 0, 10.4, 0));
    this.slew = new THREE.Group();
    this.slew.position.y = 11.1;
    this.slew.userData.dynamic = true;
    g.add(this.slew);
    this.slew.add(cyl(2.6, 2.6, 0.8, m.steelDark, 24, 0, 0.3, 0));
    this.slew.add(box(5, 3.2, 4, m.cladding, -4.5, 2.1, 0)); // machinery house
    this.slew.add(box(4.5, 3.8, 4.5, m.concrete, -8.5, 2.2, 0)); // counterweight
    this.slew.add(box(2.2, 2.2, 2, m.yellow, 1.4, 2.4, -2.8)); // operator cab
    this.slew.add(box(2.24, 1.0, 2.04, m.glass, 1.6, 2.8, -2.8));
    this.luff = new THREE.Group();
    this.luff.position.set(1.5, 2.4, 0);
    this.luff.userData.dynamic = true;
    this.slew.add(this.luff);
    const boomLen = 40;
    // Lattice boom with belt
    for (const z of [-1.4, 1.4]) {
      this.luff.add(box(boomLen, 0.4, 0.4, m.yellow, boomLen / 2, 1.6, z));
      this.luff.add(box(boomLen, 0.4, 0.4, m.yellow, boomLen / 2, -0.4, z));
      for (let x = 0; x < boomLen; x += 4) {
        this.luff.add(strut(new THREE.Vector3(x, -0.4, z), new THREE.Vector3(x + 4, 1.6, z), 0.1, m.yellow, 4));
      }
    }
    this.luff.add(box(boomLen, 0.15, 2.0, m.belt, boomLen / 2, 0.3, 0));
    this.luff.add(box(boomLen, 0.06, 0.06, m.orange, boomLen / 2, 2.4, 1.6));
    // Telescopic loading chute at boom tip
    const chute = new THREE.Group();
    chute.position.set(boomLen, -0.4, 0);
    chute.add(cyl(1.0, 0.7, 4.5, m.steelDark, 14, 0, -2.4, 0));
    chute.add(cyl(0.75, 0.6, 2.4, m.rust, 14, 0, -5.4, 0));
    this.chuteTip.position.set(0, -6.6, 0);
    chute.add(this.chuteTip);
    this.luff.add(chute);
    // Luffing cable stays from A-frame
    this.slew.add(strut(new THREE.Vector3(-2, 0.6, 0), new THREE.Vector3(-1, 9.5, 0), 0.35, m.yellow));
    this.slew.userData.stayTop = new THREE.Vector3(-1, 9.5, 0);
    tagPickable(g, 'SL-01', 'machine');
    g.userData.grounded = { halfW: 0, halfD: 0, skip: true };
    this.jetty.add(g);
  }

  private buildBarges() {
    const m = materials();
    const hull = hullGeometry();
    this.telemetry.barges.forEach((state, i) => {
      const g = new THREE.Group();
      g.add(mesh(hull, m.hull));
      g.add(box(BARGE_B - 0.4, 0.2, BARGE_L - 1, m.hullDeck, 0, HULL_H - 0.05, 0));
      // Hold coaming + side walls
      for (const x of [-BARGE_B / 2 + 1.2, BARGE_B / 2 - 1.2]) g.add(box(0.5, 2.4, BARGE_L - 14, m.hull, x, HULL_H + 1.1, 0));
      for (const z of [-(BARGE_L - 14) / 2, (BARGE_L - 14) / 2]) g.add(box(BARGE_B - 2.4, 2.4, 0.5, m.hull, 0, HULL_H + 1.1, z));
      // Draft marks (white) on hull side
      for (let k = 1; k <= 5; k++) g.add(box(0.06, 0.12, 1.6, m.tankWhite, BARGE_B / 2 + 0.02, k, -BARGE_L / 2 + 8));
      // Bollards
      for (const z of [-BARGE_L / 2 + 3, BARGE_L / 2 - 3]) for (const x of [-8, 8]) g.add(cyl(0.35, 0.35, 0.9, m.steelDark, 10, x, HULL_H + 0.45, z));
      // Coal load: ridged pile inside the hold scaled by tonnage.
      const loadGeo = new THREE.CylinderGeometry(0.01, 1, 1, 4, 1).rotateY(Math.PI / 4);
      loadGeo.translate(0, 0.5, 0);
      const load = mesh(loadGeo, m.coal);
      load.scale.set((BARGE_B - 3) * 0.7, 0.01, (BARGE_L - 15) * 0.7);
      load.position.y = HULL_H - 0.1;
      load.userData.noBake = true;
      g.userData.dynamic = true;
      g.add(load);
      const label = makeLabel(state.id, { px: 1, color: '#33d1ff', sub: ' ' });
      label.position.set(0, HULL_H + 16, 0);
      label.userData.flyTo = { entity: state.id, kind: 'barge' };
      g.add(label);
      const pos = i === 0 ? BERTH : MOORING;
      tagPickable(g, state.id, 'barge');
      label.userData.entityId = undefined;
      this.jetty.add(g);
      this.barges.push({ state, group: g, load, label, labelTimer: 0, x: pos.x, z: pos.z, own: bargeStart(i) });
    });
  }

  private buildTug() {
    const m = materials();
    const g = new THREE.Group();
    const s = new THREE.Shape();
    s.moveTo(-9, -3.6);
    s.lineTo(5, -3.6);
    s.quadraticCurveTo(10, -2, 10.5, 0);
    s.quadraticCurveTo(10, 2, 5, 3.6);
    s.lineTo(-9, 3.6);
    s.lineTo(-9, -3.6);
    const hullGeo = new THREE.ExtrudeGeometry(s, { depth: 3.2, bevelEnabled: false });
    hullGeo.rotateX(-Math.PI / 2);
    g.add(mesh(hullGeo, m.tugBlue));
    g.add(box(19, 0.3, 7, m.hullDeck, 0.5, 3.3, 0));
    g.add(box(7, 3.2, 5.4, m.tugWhite, 1, 4.9, 0));
    g.add(box(4.5, 2, 4.6, m.tugWhite, 1.6, 7.4, 0));
    g.add(box(4.55, 0.8, 4.65, m.glass, 1.6, 7.6, 0));
    g.add(cyl(0.5, 0.5, 2.6, m.orange, 10, -2.5, 7.5, 0));
    g.add(cyl(0.12, 0.12, 4, m.galv, 6, 2, 10, 0));
    for (let x = -8; x <= 8; x += 2.2) g.add(cyl(0.55, 0.55, 0.6, m.rubber, 10, x, 2.2, 3.7).rotateX(Math.PI / 2));
    this.tug = g;
    g.userData.dynamic = true;
    g.position.set(this.tugOwn.x, 0, this.tugOwn.z);
    tagPickable(g, 'TB-01', 'machine');
    this.jetty.add(g);
  }

  update(dt: number, ctx: ZoneContext) {
    const p = ctx.stream.plant;
    this.seaMat.uniforms.uTime.value = ctx.t;
    const cv = this.conveyors;
    for (const c of cv) c.speed = (p.cv['CV-04'] / 2000) * 4.6;
    for (const c of cv) c.update(dt);
    for (const s of this.stockpiles) s.update(ctx.wall);
    // The North Stockpile label stays clear of the cone when people make it taller.
    const nth = this.stockpiles[0];
    if (this.northLabel && nth) {
      const at = nth.mesh.position;
      this.northLabel.position.set(at.x, at.y + Math.max(32, nth.top + 20), at.z);
    }

    // Shiploader trimming: slew sweeps the chute along the hold, luff tracks pile height.
    const loading = ctx.stream.barges.some((b) => b.status === 'loading');
    const sweep = loading ? Math.sin(ctx.t * 0.09) * 0.42 : 0.6;
    this.slew.rotation.y = THREE.MathUtils.lerp(this.slew.rotation.y, sweep, 0.03);
    const luff = -0.12 + p.shiploaderBoom * 0.08;
    this.luff.rotation.z = THREE.MathUtils.lerp(this.luff.rotation.z, loading ? luff : 0.35, 0.03);

    // Barges: float at draft, trim pitch; placed where their GNSS says (berth / mooring / departure).
    for (const b of this.barges) {
      const st = b.state;
      stepBarge(b.own, st.status as BargeStatus, dt);
      const at = gnssAt(st.id) ?? b.own;
      b.x = at.x;
      b.z = at.z;
      const bob = Math.sin(ctx.t * 0.8 + b.x) * 0.08;
      b.group.position.set(b.x, WATER_Y - st.draft + bob, b.z);
      b.group.rotation.x = THREE.MathUtils.lerp(b.group.rotation.x, -Math.atan2(st.trim, BARGE_L), 0.05);
      b.group.rotation.z = Math.sin(ctx.t * 0.5 + b.z) * 0.004;
      const fill = st.tonnes / st.capacity;
      b.load.scale.y = Math.max(0.01, 2.2 + fill * 5.0) * (fill > 0.002 ? 1 : 0.005);
      b.load.scale.x = (BARGE_B - 3) * (0.55 + fill * 0.25);
      b.load.scale.z = (BARGE_L - 15) * (0.55 + fill * 0.25);
      b.labelTimer -= dt;
      if (b.labelTimer <= 0) {
        b.labelTimer = 0.5;
        updateLabel(b.label, `${st.id} · ${Math.round(fill * 100)}%`, `${Math.round(st.tonnes).toLocaleString()} t · draft ${st.draft.toFixed(2)} m`);
      }
    }

    // Coal stream from chute tip to the pile surface (in zone-root space, so
    // floating-origin rebases of the world never offset it).
    const active = this.barges.find((b) => b.state.status === 'loading' && Math.hypot(b.x - BERTH.x, b.z - BERTH.z) < 3);
    this.chuteTip.getWorldPosition(this.tmp);
    const top = this.root.worldToLocal(this.tmp).clone();
    const floor = active ? active.group.position.y + HULL_H + active.load.scale.y * 0.6 : WATER_Y;
    const flowing = !!active && p.cv['CV-04'] > 200;
    const mtx = new THREE.Matrix4();
    const n = this.streamOffsets.length;
    for (let i = 0; i < n; i++) {
      this.streamOffsets[i] = (this.streamOffsets[i] + dt * 1.4) % 1;
      const t = this.streamOffsets[i];
      const y = top.y - (top.y - floor) * t * t;
      const s = flowing ? 0.7 + ((i * 37) % 10) / 14 : 0;
      mtx.makeScale(s, s, s).setPosition(top.x + Math.sin(i * 2.1) * 0.5, y, top.z + Math.cos(i * 1.3) * 0.5);
      this.stream.setMatrixAt(i, mtx);
    }
    this.stream.instanceMatrix.needsUpdate = true;

    // Tug: where its GNSS says (escorting a departing barge, otherwise on station).
    const departing = this.barges.find((b) => b.state.status === 'departing');
    stepTug(this.tugOwn, departing?.own, dt);
    const tg = this.tug;
    const ta = gnssAt('TB-01');
    tg.position.x = ta?.x ?? this.tugOwn.x;
    tg.position.z = ta?.z ?? this.tugOwn.z;
    const want = ta ? (ta.yaw ?? tg.rotation.y) : this.tugOwn.yaw;
    tg.rotation.y += Math.atan2(Math.sin(want - tg.rotation.y), Math.cos(want - tg.rotation.y)) * Math.min(1, dt * 4);
    tg.position.y = WATER_Y - 2.0 + Math.sin(ctx.t * 1.1) * 0.12;
  }

  setThermal(on: boolean) {
    for (const s of this.stockpiles) s.setThermal(on);
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const b = this.barges.find((x) => x.state.id === id);
    if (b) {
      out.copy(JETTY.toScene(b.group.position.x, b.group.position.z, b.group.position.y));
      return true;
    }
    const s = this.stockpiles.find((x) => x.state.id === id);
    if (s) {
      out.copy(s.state.center);
      return true;
    }
    if (id === 'SL-01') {
      out.copy(LAYOUT.shiploader);
      return true;
    }
    if (id === 'TB-01') {
      out.copy(JETTY.toScene(this.tug.position.x, this.tug.position.z, this.tug.position.y));
      return true;
    }
    if (id === 'TT-01') {
      out.set(LAYOUT.transferTower.x, heightAt(LAYOUT.transferTower.x, LAYOUT.transferTower.z) + 10, LAYOUT.transferTower.z);
      return true;
    }
    if (id === 'JT-01') {
      out.copy(JETTY.toScene(-JETTY.length / 2, 3, DECK_Y));
      return true;
    }
    const c = this.conveyors.find((x) => x.id === id);
    if (c) {
      out.copy(c.start).lerp(c.end, 0.5);
      return true;
    }
    return false;
  }
}
