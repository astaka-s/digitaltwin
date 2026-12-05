import * as THREE from 'three';
import { gradedProfile, heightAt, PIT, registerPad, registerRoad, SEA_Y, setSump } from '../scene/terrain/heightfield';
import { SITE_POINTS } from './sitePoints';

/**
 * Site master layout in floating-origin scene metres, built on the surveyed
 * points (sitePoints.ts) and the real terrain. Shared by the 3D zones and the
 * telemetry simulator so fleet GPS and rendered trucks agree.
 *
 * Flow: pit coal floor → in-pit ramp → HR-1 → CPP (ROM hopper) → wash plant →
 * clean coal stockpile → CHR-1 via Pos Martani and Simpang Telkom, past the
 * North Stockpile → Bunati port stockyard → CV-04 → transfer tower → CV-05
 * on the jetty trestle → shiploader → barges.
 */

const SP = SITE_POINTS;
const V = (x: number, z: number, y = 0) => new THREE.Vector3(x, y, z);

/** Plant cluster: designed around a local origin, placed at the CPP pad. */
const P = { x: SP.cpp.x - 105, z: SP.cpp.z };
const pl = (x: number, z: number, y = 0) => V(P.x + x, P.z + z, y);

// ── Pads (registered before roads so road profiles meet them flush) ────────

export const CPP_PAD = registerPad({ x: SP.cpp.x, z: SP.cpp.z, rx: 150, rz: 100, y: 0 });
registerPad({ x: P.x - 60, z: P.z + 80, rx: 32, rz: 24, y: 0 }); // fuel bay
const PORT_C = { x: SP.stockpileBunati.x + 26, z: SP.stockpileBunati.z - 5 };
export const PORT_PAD = registerPad({ x: PORT_C.x, z: PORT_C.z, rx: 125, rz: 75 });
export const NORTH_PAD = registerPad({ x: SP.northStockpile.x + 10, z: SP.northStockpile.z, rx: 70, rz: 55 });
const TT = SP.conveyorPort;
export const TRANSFER_PAD = registerPad({ x: TT.x - 6, z: TT.z - 14, rx: 22, rz: 20 });

// ── Helpers ──────────────────────────────────────────────────────────────

function offsetPolyline(pts: THREE.Vector2[], off: number): THREE.Vector2[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const d = new THREE.Vector2(b.x - a.x, b.y - a.y).normalize();
    // Right-hand side of travel direction in X/Z (Y up, +Z south).
    return new THREE.Vector2(p.x - d.y * off, p.y + d.x * off);
  });
}

/** Densely resample a 2D control polyline (centripetal Catmull-Rom) at ~`step` m. */
function centreline(ctrl: [number, number][], step: number) {
  const curve = new THREE.CatmullRomCurve3(
    ctrl.map(([x, z]) => V(x, z)),
    false,
    'centripetal',
  );
  return curve.getSpacedPoints(Math.max(8, Math.round(curve.getLength() / step)));
}

export interface RoutePolyline {
  pts: THREE.Vector3[];
  cum: number[];
  length: number;
}

function buildLoop(center: THREE.Vector3[], laneOffset: number, step: number): { loop: RoutePolyline; out: THREE.Vector2[]; inn: THREE.Vector2[] } {
  const c2 = center.map((p) => new THREE.Vector2(p.x, p.z));
  const out = offsetPolyline(c2, laneOffset);
  const inn = offsetPolyline([...c2].reverse(), laneOffset);
  const curve = new THREE.CatmullRomCurve3(
    [...out, ...inn].map((p) => V(p.x, p.y)),
    true,
    'centripetal',
    0.5,
  );
  const pts = curve.getSpacedPoints(Math.round(curve.getLength() / step));
  pts.pop(); // closed: last == first
  for (const p of pts) p.y = heightAt(p.x, p.z);
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) cum.push(cum[i - 1] + pts[i % pts.length].distanceTo(pts[i - 1]));
  return { loop: { pts, cum, length: cum[cum.length - 1] }, out, inn };
}

function nearestS(route: RoutePolyline, x: number, z: number) {
  let best = Infinity;
  let bi = 0;
  route.pts.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) {
      best = d;
      bi = i;
    }
  });
  return route.cum[bi];
}

/** Sample position + heading at arc length s (wraps). */
export function sampleRoute(route: RoutePolyline, s: number, outPos: THREE.Vector3, outDir: THREE.Vector3) {
  const L = route.length;
  s = ((s % L) + L) % L;
  let lo = 0;
  let hi = route.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (route.cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const a = route.pts[lo % route.pts.length];
  const b = route.pts[hi % route.pts.length];
  const seg = route.cum[hi] - route.cum[lo] || 1;
  const t = (s - route.cum[lo]) / seg;
  outPos.lerpVectors(a, b, t);
  outDir.subVectors(b, a).normalize();
  return outPos;
}

function poseOn(route: RoutePolyline, s: number) {
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  sampleRoute(route, s, pos, dir);
  return { pos, dir };
}

// ── Pit working positions ────────────────────────────────────────────────

// South crest edge (SW → SE corner) and its inward normal: the ramp runs down
// along this wall from the crest exit near the SE corner.
const SW = SP.pit[3];
const SE = SP.pit[2];
const along = V(SW.x - SE.x, SW.z - SE.z).normalize(); // westward along the wall
const inward = V(-along.z, along.x); // into the pit (north)
const onWall = (s: number, d: number) => V(SE.x + along.x * s + inward.x * d, SE.z + along.z * s + inward.z * d);
const exitPt = onWall(150, 0);
const rampTop = exitPt;
const rampFoot = onWall(150 + 800, PIT.pitch * PIT.benches);
const floorEdge = V(rampFoot.x + inward.x * 450 - along.x * 100, rampFoot.z + inward.z * 450 - along.z * 100);
const loadFace = V(floorEdge.x + inward.x * 130 + along.x * 40, floorEdge.z + inward.z * 130 + along.z * 40);

setSump(loadFace.x + 230, loadFace.z + 90);

// ── HR-1: coal floor → ramp → crest → CPP ────────────────────────────────

const HR_IN_PIT: { p: THREE.Vector3; y: () => number }[] = [
  { p: loadFace, y: () => PIT.deepY },
  { p: floorEdge, y: () => PIT.deepY },
  { p: rampFoot, y: () => PIT.floorY },
];
const RAMP_STEPS = [0.25, 0.5, 0.75].map((t) => onWall(150 + 800 * (1 - t), PIT.pitch * PIT.benches * (1 - t)));
const HR_OUTSIDE: [number, number][] = [
  [exitPt.x, exitPt.z],
  [exitPt.x + 55, exitPt.z + 55],
  [1330, 1238],
  [1550, 1262],
  [1900, 1266],
  [2040, 1300],
  [2080, 1420],
  [2088, 1560],
  [P.x - 122, P.z + 6],
  [P.x - 98, P.z + 26],
  [P.x - 66, P.z + 46],
  [P.x - 28, P.z + 54], // weighbridge
  [P.x - 2, P.z + 50],
  [P.x + 14, P.z + 36],
  [P.x + 22, P.z + 20], // ROM hopper
];

const LANE_OFFSET = 4.2;
export const ROAD_WIDTH = 17;

/** HR-1 centreline with design levels (Vector3.y = finished road level). */
export const ROAD_CENTER: THREE.Vector3[] = (() => {
  const ctrl: [number, number][] = [...HR_IN_PIT.map(({ p }) => [p.x, p.z] as [number, number]), ...RAMP_STEPS.map((p) => [p.x, p.z] as [number, number]), ...HR_OUTSIDE];
  const pts = centreline(ctrl, 5);
  // Index of the crest exit: everything before it is in-pit with explicit levels.
  let iExit = 0;
  let best = Infinity;
  pts.forEach((p, i) => {
    const d = (p.x - exitPt.x) ** 2 + (p.z - exitPt.z) ** 2;
    if (d < best) ((best = d), (iExit = i));
  });
  const outside = pts.slice(iExit);
  const prof = gradedProfile(outside, 60, 0.07);
  outside.forEach((p, i) => (p.y = prof[i]));
  // In-pit: deep floor → stages → ramp foot (floor level) → ramp → crest exit, linear in arc length.
  const keys = HR_IN_PIT.map(({ p, y }) => ({ p, y: y() }));
  keys.push({ p: exitPt, y: prof[0] });
  const kIdx = keys.map((k) => {
    let bi = 0;
    let bd = Infinity;
    pts.forEach((p, i) => {
      if (i > iExit) return;
      const d = (p.x - k.p.x) ** 2 + (p.z - k.p.z) ** 2;
      if (d < bd) ((bd = d), (bi = i));
    });
    return bi;
  });
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  for (let i = 0; i < iExit; i++) {
    let k = 0;
    while (k < kIdx.length - 2 && i >= kIdx[k + 1]) k++;
    const a = kIdx[k];
    const b = kIdx[k + 1];
    const t = b > a ? (cum[i] - cum[a]) / (cum[b] - cum[a]) : 0;
    pts[i].y = keys[k].y + (keys[k + 1].y - keys[k].y) * THREE.MathUtils.clamp(t, 0, 1);
  }
  registerRoad(pts, ROAD_WIDTH / 2);
  return pts;
})();

const haul = buildLoop(ROAD_CENTER, LANE_OFFSET, 2.5);
export const HAUL_LOOP = haul.loop;

/** Truck stops: loading at the pit face, dumping at the ROM hopper after the U-turn. */
export const STATIONS = {
  load: nearestS(HAUL_LOOP, haul.out[0].x, haul.out[0].y) + 2,
  dump: nearestS(HAUL_LOOP, haul.inn[0].x, haul.inn[0].y) + 5,
  weighbridge: nearestS(HAUL_LOOP, P.x - 28, P.z + 54 + LANE_OFFSET),
};
export const LOAD_POSE = poseOn(HAUL_LOOP, STATIONS.load);
export const DUMP_POSE = poseOn(HAUL_LOOP, STATIONS.dump);

// ── CHR-1: CPP → Pos Martani → Simpang Telkom → North SP → Bunati ─────────

const MT = SP.posMartani;
const TK = SP.simpangTelkom;
const COAL_CTRL: [number, number][] = [
  [P.x + 204, P.z + 44],
  [P.x + 218, P.z + 80],
  [P.x + 270, P.z + 100],
  [2620, 1716],
  [2800, 1688],
  [3000, 1668],
  [MT.x - 30, MT.z + 8],
  [MT.x, MT.z + 30],
  [MT.x + 4, MT.z + 120],
  [MT.x + 6, 2400],
  [MT.x + 2, 3200],
  [MT.x - 40, 3282],
  [2900, 3290],
  [2600, 3292],
  [2525, 3300],
  [2490, 3360],
  [2486, 4300],
  [2482, 5300],
  [2479, 6250],
  [2470, 6600],
  [2448, 6900],
  [2420, 7150],
  [2370, 7340],
  [2290, 7425],
  [TK.x + 10, TK.z + 6],
  [TK.x + 9, TK.z + 140],
  [2216, 8600],
  [2224, 9700],
  [2231, 10800],
  [2236, SP.northStockpile.z],
  [2239, 12300],
  [2240, PORT_C.z - 150],
  [2240, PORT_C.z - 85],
];
const COAL_LANE_OFFSET = 3.1;
export const COAL_ROAD_WIDTH = 12;

export const COAL_ROAD_CENTER: THREE.Vector3[] = (() => {
  const pts = centreline(COAL_CTRL, 6);
  const prof = gradedProfile(pts, 90, 0.05);
  pts.forEach((p, i) => (p.y = prof[i]));
  registerRoad(pts, COAL_ROAD_WIDTH / 2);
  return pts;
})();

const coal = buildLoop(COAL_ROAD_CENTER, COAL_LANE_OFFSET, 4);
export const COAL_LOOP = coal.loop;

/** CHR-1 stops: loader at the clean coal stockpile, tip point at the port stockyard. */
export const COAL_STATIONS = {
  load: nearestS(COAL_LOOP, coal.out[0].x, coal.out[0].y) + 2,
  dump: nearestS(COAL_LOOP, coal.inn[0].x, coal.inn[0].y) + 4,
};
export const COAL_LOAD_POSE = poseOn(COAL_LOOP, COAL_STATIONS.load);
export const COAL_DUMP_POSE = poseOn(COAL_LOOP, COAL_STATIONS.dump);

/** Hauling-road checkpoints (guard post, boom gate, CCTV). */
export const CHECKPOINTS = [
  { id: 'CP-MTN', name: 'Pos Martani', ...nearestOnRoad(MT.x, MT.z) },
  { id: 'CP-TLK', name: 'Simpang Telkom', ...nearestOnRoad(TK.x, TK.z + 40) },
];
function nearestOnRoad(x: number, z: number) {
  let bi = 0;
  let bd = Infinity;
  COAL_ROAD_CENTER.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bd) ((bd = d), (bi = i));
  });
  const a = COAL_ROAD_CENTER[Math.max(0, bi - 2)];
  const b = COAL_ROAD_CENTER[Math.min(COAL_ROAD_CENTER.length - 1, bi + 2)];
  return { pos: COAL_ROAD_CENTER[bi].clone(), dir: b.clone().sub(a).setY(0).normalize(), s: bi / (COAL_ROAD_CENTER.length - 1) };
}

// ── Jetty frame: transfer tower → trestle → loading head ─────────────────

const JETTY_START = V(TT.x, TT.z);
const JETTY_END = V(SP.jetty.x, SP.jetty.z);
const jDir = JETTY_END.clone().sub(JETTY_START).normalize();
/** Port jetty frame: local +x runs out along the trestle, origin at the shiploader. */
export const JETTY = {
  start: JETTY_START,
  end: JETTY_END,
  dir: jDir,
  length: JETTY_START.distanceTo(JETTY_END),
  /** Group rotation that maps local +x onto the trestle direction. */
  yaw: Math.atan2(-jDir.z, jDir.x),
  deckY: SEA_Y + 6,
  waterY: SEA_Y,
  /** Jetty-local (x along trestle from the shiploader, z to the right) → scene. */
  toScene(lx: number, lz: number, y = 0) {
    // Local +z maps to (sin yaw, cos yaw) in x/z for a rotation of `yaw` about +y.
    return V(JETTY_END.x + jDir.x * lx + Math.sin(this.yaw) * lz, JETTY_END.z + jDir.z * lx + Math.cos(this.yaw) * lz, y);
  },
};

/** Key assets (scene metres; y resolved via heightAt at build time unless set). */
export const LAYOUT = {
  pitCenter: V(0, 0),
  loadFace: loadFace,
  rampTop,
  rampFoot,
  weighbridge: pl(-28, 54),
  fuelBay: pl(-62, 82),
  // Hopper sits behind the dump pose so trucks reverse-dump into it.
  hopper: DUMP_POSE.pos.clone().addScaledVector(DUMP_POSE.dir, -14),
  crusher: pl(62, -8),
  screens: pl(118, -8),
  dmc: pl(150, -8),
  thickener: pl(152, 44),
  romStockpile: pl(70, -58),
  cleanStockpile: pl(205, -8),
  controlRoom: pl(100, 38),
  mcc: pl(88, -32),
  plantOrigin: V(P.x, P.z),
  northStockpile: V(SP.northStockpile.x + 20, SP.northStockpile.z + 6),
  portStockA: V(PORT_C.x - 78, PORT_C.z + 8),
  portStockB: V(COAL_DUMP_POSE.pos.x - 6, COAL_DUMP_POSE.pos.z + 52),
  reclaim: V(PORT_C.x + 10, PORT_C.z + 48),
  transferTower: V(TT.x, TT.z),
  shiploader: JETTY.toScene(0, 0, JETTY.deckY),
  bargeA: JETTY.toScene(40, -2, SEA_Y),
  bargeB: JETTY.toScene(48, 70, SEA_Y),
  tug: JETTY.toScene(76, -50, SEA_Y),
  /** Slope radar on the coal floor, watching the south highwall west of the ramp. */
  radar: V(loadFace.x - 420, loadFace.z + 60),
  /** Monitored highwall section (centre on the crest, and the inward direction). */
  wall: { crest: onWall(150 + 1250, 0), along, inward },
  chuteCV02: pl(157, -8, 15),
};

export const ZONE_LABELS = {
  pit: 'Open Pit · Block A',
  haul: 'Haul Road · HR-1',
  plant: 'CPP · Crushing & Wash',
  port: 'Bunati Port · Barge Jetty',
  coal: 'Coal Hauling Road · CHR-1',
  north: 'North Stockpile',
};
