import * as THREE from 'three';
import { heightAt, registerRoadCenterline, PIT, PORT_SHIFT } from '../scene/terrain/heightfield';

/**
 * Site master layout in floating-origin scene metres. Shared by the 3D zones
 * and the telemetry simulator so fleet GPS and rendered trucks agree.
 */

/** Haul road centreline: pit loading face → in-pit ramp → crest → weighbridge → ROM hopper. */
const CENTER_2D: [number, number][] = [
  [-326, 14],
  [-300, 5],
  [-262, 0],
  [-230, 0],
  [-190, 0],
  [-150, 0],
  [-122, 6],
  [-98, 26],
  [-66, 46],
  [-28, 54],
  [-2, 50],
  [14, 36],
  [22, 20],
];

const LANE_OFFSET = 4.2;
export const ROAD_WIDTH = 17;

function offsetPolyline(pts: THREE.Vector2[], off: number): THREE.Vector2[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const d = new THREE.Vector2(b.x - a.x, b.y - a.y).normalize();
    // Right-hand side of travel direction in X/Z (Y up, +Z south).
    return new THREE.Vector2(p.x - d.y * off, p.y + d.x * off);
  });
}

const centerCurve = new THREE.CatmullRomCurve3(
  CENTER_2D.map(([x, z]) => new THREE.Vector3(x, 0, z)),
  false,
  'centripetal',
);

/** Dense centreline used to flatten terrain beneath the road. */
export const ROAD_CENTER: THREE.Vector3[] = centerCurve.getSpacedPoints(110);
registerRoadCenterline(ROAD_CENTER.map((p) => ({ x: p.x, z: p.z })));
for (const p of ROAD_CENTER) p.y = heightAt(p.x, p.z);

const center2 = ROAD_CENTER.map((p) => new THREE.Vector2(p.x, p.z));
const outbound = offsetPolyline(center2, LANE_OFFSET);
const inbound = offsetPolyline([...center2].reverse(), LANE_OFFSET);

const loopCurve = new THREE.CatmullRomCurve3(
  [...outbound, ...inbound].map((p) => new THREE.Vector3(p.x, 0, p.y)),
  true,
  'centripetal',
  0.5,
);

export interface RoutePolyline {
  pts: THREE.Vector3[];
  cum: number[];
  length: number;
}

function buildPolyline(curve: THREE.Curve<THREE.Vector3>, n: number): RoutePolyline {
  const pts = curve.getSpacedPoints(n);
  pts.pop(); // closed: last == first
  for (const p of pts) p.y = heightAt(p.x, p.z);
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    cum.push(cum[i - 1] + pts[i % pts.length].distanceTo(pts[i - 1]));
  }
  return { pts, cum, length: cum[cum.length - 1] };
}

export const HAUL_LOOP = buildPolyline(loopCurve, 1600);

/**
 * Coal haul road CHR-1: clean coal stockpile loadout (CPP) → port stockyard.
 * Contractor road tippers on a fairly direct, gently curving road east to the
 * river port (~1.5× the pit → ROM haul). Two lanes, narrower than HR-1.
 * Turnarounds at both ends: load at the CPP, tip at the south toe of port
 * stockpile B (the last leg runs north so trucks back up to the pile).
 */
const PB = { x: 320 + PORT_SHIFT, z: 30 };
const COAL_CENTER_2D: [number, number][] = [
  [204, 44],
  [218, 80],
  [270, 100],
  [370, 106],
  [480, 100],
  [590, 108],
  [PB.x - 40, 112],
  [PB.x - 6, 106],
  [PB.x, 80],
];
const COAL_LANE_OFFSET = 3.1;
export const COAL_ROAD_WIDTH = 12;

const coalCenterCurve = new THREE.CatmullRomCurve3(COAL_CENTER_2D.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
export const COAL_ROAD_CENTER: THREE.Vector3[] = coalCenterCurve.getSpacedPoints(120);
registerRoadCenterline(COAL_ROAD_CENTER.map((p) => ({ x: p.x, z: p.z })));
for (const p of COAL_ROAD_CENTER) p.y = heightAt(p.x, p.z);
const coal2 = COAL_ROAD_CENTER.map((p) => new THREE.Vector2(p.x, p.z));
const coalOut = offsetPolyline(coal2, COAL_LANE_OFFSET);
const coalIn = offsetPolyline([...coal2].reverse(), COAL_LANE_OFFSET);
export const COAL_LOOP = buildPolyline(
  new THREE.CatmullRomCurve3([...coalOut, ...coalIn].map((p) => new THREE.Vector3(p.x, 0, p.y)), true, 'centripetal', 0.5),
  2000,
);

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

const firstIn = inbound[0];
const firstOut = outbound[0];

/** Truck stops: loading at the pit face, dumping at the ROM hopper after the U-turn. */
export const STATIONS = {
  load: nearestS(HAUL_LOOP, firstOut.x, firstOut.y) + 2,
  dump: nearestS(HAUL_LOOP, firstIn.x, firstIn.y) + 5,
  weighbridge: nearestS(HAUL_LOOP, -28, 54 + LANE_OFFSET),
};

function poseAt(s: number) {
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  sampleRoute(HAUL_LOOP, s, pos, dir);
  return { pos, dir };
}

export const LOAD_POSE = poseAt(STATIONS.load);
export const DUMP_POSE = poseAt(STATIONS.dump);

/** CHR-1 stops: loader at the clean coal stockpile, tip point at the port stockyard. */
export const COAL_STATIONS = {
  load: nearestS(COAL_LOOP, coalOut[0].x, coalOut[0].y) + 2,
  dump: nearestS(COAL_LOOP, coalIn[0].x, coalIn[0].y) + 4,
};
function coalPoseAt(s: number) {
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  sampleRoute(COAL_LOOP, s, pos, dir);
  return { pos, dir };
}
export const COAL_LOAD_POSE = coalPoseAt(COAL_STATIONS.load);
export const COAL_DUMP_POSE = coalPoseAt(COAL_STATIONS.dump);

/** Key assets (scene metres, y resolved via heightAt at build time). */
export const LAYOUT = {
  pitCenter: new THREE.Vector3(PIT.cx, 0, PIT.cz),
  weighbridge: new THREE.Vector3(-28, 0, 54),
  fuelBay: new THREE.Vector3(-62, 0, 82),
  // Hopper sits behind the dump pose so trucks reverse-dump into it.
  hopper: DUMP_POSE.pos.clone().addScaledVector(DUMP_POSE.dir, -14),
  crusher: new THREE.Vector3(62, 0, -8),
  screens: new THREE.Vector3(118, 0, -8),
  dmc: new THREE.Vector3(150, 0, -8),
  thickener: new THREE.Vector3(152, 0, 44),
  romStockpile: new THREE.Vector3(70, 0, -58),
  cleanStockpile: new THREE.Vector3(205, 0, -8),
  portStockA: new THREE.Vector3(320 + PORT_SHIFT, 0, -32),
  portStockB: new THREE.Vector3(320 + PORT_SHIFT, 0, 30),
  shiploader: new THREE.Vector3(452 + PORT_SHIFT, 0, -8),
  bargeA: new THREE.Vector3(492 + PORT_SHIFT, 0, -10),
  bargeB: new THREE.Vector3(500 + PORT_SHIFT, 0, 62),
  tug: new THREE.Vector3(528 + PORT_SHIFT, 0, -58),
  radar: new THREE.Vector3(-318, 0, 126),
  chuteCV02: new THREE.Vector3(157, 15, -8),
};

export const ZONE_LABELS = {
  pit: 'Open Pit · Block A',
  haul: 'Haul Road · HR-1',
  plant: 'CPP · Crushing & Wash',
  port: 'River Jetty · Barge Loading',
  coal: 'Coal Haul Road · CHR-1',
};
