import * as THREE from 'three';
import type { Zone, ZoneContext } from '../core/zone';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, mesh, snapToGround, strut, tagPickable, updateLabel } from '../core/builders';
import { buildConveyor, type Conveyor } from '../core/conveyor';
import { Stockpile } from '../core/stockpile';
import { createWaterMaterial } from '../core/water';
import { buildContainerHut, buildLightTower } from '../core/props';
import { heightAt, PORT_SHIFT, RIVER, TERRAIN_BOUNDS } from '../terrain/heightfield';
import { LAYOUT, ZONE_LABELS } from '../../data/siteLayout';
import type { BargeState, MockTelemetryStream } from '../../data/mockTelemetryStream';

/**
 * River port: animated river, port stockyard (fed by the CHR-1 coal tippers),
 * jetty conveyor CV-04, a travelling luffing shiploader with slew/luff
 * trimming motion and a live coal stream, two barges whose draft and trim
 * follow loading telemetry, and a harbour tug.
 */

const DECK_Y = 2.2;
const BERTH = new THREE.Vector3(LAYOUT.bargeA.x, 0, LAYOUT.bargeA.z);
const MOORING = new THREE.Vector3(LAYOUT.bargeB.x + 4, 0, LAYOUT.bargeB.z + 22);
const BARGE_L = 78;
const BARGE_B = 22;
const HULL_H = 5.6;

interface BargeView {
  state: BargeState;
  group: THREE.Group;
  load: THREE.Mesh;
  label: THREE.Sprite;
  labelTimer: number;
  x: number;
  z: number;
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
  private conveyors: Conveyor[] = [];
  private river: THREE.Mesh;
  private riverMat: THREE.ShaderMaterial;
  private barges: BargeView[] = [];
  private slew!: THREE.Group;
  private luff!: THREE.Group;
  private chuteTip = new THREE.Object3D();
  private stream: THREE.InstancedMesh;
  private streamOffsets: Float32Array;
  private tug!: THREE.Group;
  private tugPos = new THREE.Vector3(LAYOUT.tug.x, 0, LAYOUT.tug.z);
  private tmp = new THREE.Vector3();

  constructor(private telemetry: MockTelemetryStream) {
    this.root.name = 'BargePortZone';
    const m = materials();

    // ── River ────────────────────────────────────────────────
    const { maxZ, minZ } = TERRAIN_BOUNDS;
    this.riverMat = createWaterMaterial({ deep: '#3d3522', shallow: '#6e5c3b', flow: [0.0, 1.0], scale: 0.045, opacity: 0.97 });
    this.river = new THREE.Mesh(new THREE.PlaneGeometry(1400, (maxZ - minZ) + 7000, 1, 1), this.riverMat);
    this.river.rotation.x = -Math.PI / 2;
    this.river.position.set(RIVER.x0 + 660, RIVER.waterY, 0);
    this.river.userData.noXray = true;
    this.river.userData.noPick = true;
    this.river.receiveShadow = false;
    this.root.add(this.river);

    // ── Port stockpiles ──────────────────────────────────────
    for (const id of ['SP-PA', 'SP-PB']) {
      const sp = new Stockpile(telemetry.stockpiles.find((s) => s.id === id)!, telemetry);
      this.stockpiles.push(sp);
      this.root.add(sp.mesh);
    }

    const pa = LAYOUT.portStockA;
    // ── CV-04 (port reclaim → jetty shiploader) ─────────────
    const reclaim = new THREE.Vector3(pa.x + 34, 0, 0);
    reclaim.y = heightAt(reclaim.x, reclaim.z) + 2.6;
    const cv04 = buildConveyor('CV-04', reclaim, new THREE.Vector3(LAYOUT.shiploader.x - 12, DECK_Y + 7.4, LAYOUT.shiploader.z), { supportSpacing: 10 });
    this.conveyors.push(cv04);
    this.root.add(cv04.group);
    const reclaimHouse = box(6, 4, 6, m.cladding, 0, 1.8, 0);
    snapToGround(reclaimHouse, reclaim.x - 3, reclaim.z, 3, 3);
    this.root.add(reclaimHouse);

    this.buildJetty();
    this.buildShiploader();
    this.buildBarges();
    this.buildTug();

    // Port office, lighting
    const office = buildContainerHut(12, 6, m.tankWhite);
    office.rotation.y = Math.PI / 2;
    snapToGround(office, 392 + PORT_SHIFT, -70, 3.5, 6.5);
    this.root.add(office);
    this.root.add(buildLightTower(400 + PORT_SHIFT, -40, 0.3));
    this.root.add(buildLightTower(402 + PORT_SHIFT, 40, -0.3));

    // Coal stream from the shiploader chute into the hold.
    const n = 90;
    this.stream = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.35, 0), m.coal, n);
    this.stream.frustumCulled = false;
    this.stream.userData.noPick = true;
    this.streamOffsets = new Float32Array(n).map(() => Math.random());
    this.root.add(this.stream);

    const label = makeLabel(ZONE_LABELS.port, { px: 1.15 });
    label.position.set(450 + PORT_SHIFT, 40, -70);
    this.root.add(label);
  }

  private buildJetty() {
    const m = materials();
    const sl = LAYOUT.shiploader;
    const g = new THREE.Group();
    const x0 = RIVER.x0 - 22;
    const x1 = sl.x + 12;
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    // Deck on piles
    g.add(box(len, 1.0, 16, m.concrete, cx, DECK_Y - 0.5, sl.z));
    g.add(box(len, 0.08, 0.08, m.orange, cx, DECK_Y + 1.1, sl.z + 7.9));
    for (let x = x0 + 4; x <= x1; x += 7) {
      for (const z of [sl.z - 6.5, sl.z + 6.5]) {
        const bed = heightAt(x, z);
        if (bed > DECK_Y - 1.5) continue;
        g.add(cyl(0.45, 0.45, DECK_Y - bed + 1.5, m.steelDark, 10, x, (DECK_Y + bed - 1.5) / 2 - 0.5, z));
      }
    }
    // Abutment from the deck down into the bank
    const ab = heightAt(x0, sl.z);
    g.add(box(4, DECK_Y - ab + 2, 16, m.concrete, x0 + 1, (DECK_Y + ab - 2) / 2, sl.z));
    // Rails for the travelling shiploader
    for (const z of [sl.z - 5, sl.z + 5]) g.add(box(len - 6, 0.2, 0.3, m.steel, cx + 3, DECK_Y + 0.1, z));
    // Fenders + mooring dolphins on the river face
    for (let z = BERTH.z - 36; z <= BERTH.z + 36; z += 18) {
      const bed = heightAt(BERTH.x - BARGE_B / 2 - 3, z);
      const d = cyl(1.4, 1.4, DECK_Y - bed + 1, m.concrete, 14, BERTH.x - BARGE_B / 2 - 3, (DECK_Y + bed) / 2 + 0.5, z);
      g.add(d);
      g.add(box(0.6, 3, 2.4, m.rubber, BERTH.x - BARGE_B / 2 - 1.6, DECK_Y - 1.2, z));
    }
    // Walkway from jetty head to dolphins
    g.add(box(BERTH.x - BARGE_B / 2 - 3 - x1 + 2, 0.15, 1.4, m.galv, (x1 + BERTH.x - BARGE_B / 2 - 3) / 2, DECK_Y + 0.2, BERTH.z));
    g.userData.grounded = { halfW: 0, halfD: 0, embed: true, skip: true };
    this.root.add(g);
  }

  private buildShiploader() {
    const m = materials();
    const sl = LAYOUT.shiploader;
    const g = new THREE.Group();
    g.position.set(sl.x, DECK_Y, sl.z);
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
    this.root.add(g);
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
      const label = makeLabel(state.id, { px: 1, color: "#33d1ff", sub: " " });
      label.position.set(0, HULL_H + 16, 0);
      g.add(label);
      const pos = i === 0 ? BERTH : MOORING;
      tagPickable(g, state.id, 'barge');
      label.userData.entityId = undefined;
      this.root.add(g);
      this.barges.push({ state, group: g, load, label, labelTimer: 0, x: pos.x, z: pos.z });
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
    g.position.copy(this.tugPos);
    tagPickable(g, 'TB-01', 'machine');
    this.root.add(g);
  }

  update(dt: number, ctx: ZoneContext) {
    const p = ctx.stream.plant;
    this.riverMat.uniforms.uTime.value = ctx.t;
    const cv = this.conveyors;
    cv[0].speed = (p.cv['CV-04'] / 2000) * 4.6;
    for (const c of cv) c.update(dt);
    for (const s of this.stockpiles) s.update(ctx.wall);

    // Shiploader trimming: slew sweeps the chute along the hold, luff tracks pile height.
    const loading = ctx.stream.barges.some((b) => b.status === 'loading');
    const sweep = loading ? Math.sin(ctx.t * 0.09) * 0.42 : 0.6;
    this.slew.rotation.y = THREE.MathUtils.lerp(this.slew.rotation.y, sweep, 0.03);
    const luff = -0.12 + p.shiploaderBoom * 0.08;
    this.luff.rotation.z = THREE.MathUtils.lerp(this.luff.rotation.z, loading ? luff : 0.35, 0.03);

    // Barges: float at draft, trim pitch, move between berth / mooring / departure.
    for (const b of this.barges) {
      const st = b.state;
      const target = st.status === 'loading' ? BERTH : st.status === 'departing' ? new THREE.Vector3(BERTH.x + 30, 0, 420) : MOORING;
      const sp = st.status === 'departing' ? 4 : 2.5;
      const dx = target.x - b.x;
      const dz = target.z - b.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.05) {
        const step = Math.min(d, sp * dt);
        b.x += (dx / d) * step;
        b.z += (dz / d) * step;
      }
      if (st.status === 'waiting' && b.z > 300) {
        // Barge re-enters from upstream after departure.
        b.z = MOORING.z + 140;
        b.x = MOORING.x;
      }
      const bob = Math.sin(ctx.t * 0.8 + b.x) * 0.08;
      b.group.position.set(b.x, RIVER.waterY - st.draft + bob, b.z);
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

    // Coal stream from chute tip to the pile surface.
    const active = this.barges.find((b) => b.state.status === 'loading' && Math.hypot(b.x - BERTH.x, b.z - BERTH.z) < 3);
    this.chuteTip.getWorldPosition(this.tmp);
    const top = this.tmp.clone();
    const floor = active ? active.group.position.y + HULL_H + active.load.scale.y * 0.6 : RIVER.waterY;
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

    // Tug escorts a departing barge, otherwise holds station.
    const departing = this.barges.find((b) => b.state.status === 'departing');
    const tt = departing ? this.tmp.set(departing.x, 0, departing.z + BARGE_L / 2 + 14) : this.tugPos;
    const tg = this.tug;
    const ddx = tt.x - tg.position.x;
    const ddz = tt.z - tg.position.z;
    const dd = Math.hypot(ddx, ddz);
    if (dd > 1) {
      const step = Math.min(dd, 5 * dt);
      tg.position.x += (ddx / dd) * step;
      tg.position.z += (ddz / dd) * step;
      tg.rotation.y = THREE.MathUtils.lerp(tg.rotation.y, Math.atan2(-ddz, ddx), 0.05);
    }
    tg.position.y = RIVER.waterY - 2.0 + Math.sin(ctx.t * 1.1) * 0.12;
  }

  setThermal(on: boolean) {
    for (const s of this.stockpiles) s.setThermal(on);
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const b = this.barges.find((x) => x.state.id === id);
    if (b) {
      out.copy(b.group.position);
      return true;
    }
    const s = this.stockpiles.find((x) => x.state.id === id);
    if (s) {
      out.copy(s.state.center);
      return true;
    }
    if (id === 'SL-01') {
      out.set(LAYOUT.shiploader.x, DECK_Y, LAYOUT.shiploader.z);
      return true;
    }
    if (id === 'TB-01') {
      out.copy(this.tug.position);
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
