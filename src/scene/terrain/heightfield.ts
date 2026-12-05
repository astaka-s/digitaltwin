/**
 * Analytic site heightfield. Every placed asset (buildings, conveyors, trucks,
 * cameras) queries `heightAt` so geometry sits exactly on the rendered terrain
 * mesh, which is generated from the same function.
 *
 * Scene units are metres in the floating-origin frame (see core/geo.ts).
 */

export const PIT = {
  cx: -300,
  cz: 0,
  rx: 150,
  rz: 112,
  floorD: 0.3, // normalised radius of the pit floor
  benches: 6,
  benchH: 8,
  rampHalfWidth: 7,
} as const;

export const PIT_DEPTH = PIT.benches * PIT.benchH;

/**
 * How far east the river port sits beyond its original spot. The clean coal
 * goes CPP → port by road, so the plant–port distance is set longer than the
 * pit–plant haul (≈ 590 m vs ≈ 400 m one way).
 */
export const PORT_SHIFT = 420;

export const RIVER = {
  x0: 440 + PORT_SHIFT, // west bank toe
  waterY: -5,
  bedY: -11,
} as const;

export const SUMP = { x: -322, z: -28, r: 13, depth: 3.2 } as const;

/** Flat working pads (plant, port, fuel bay). */
export const PADS: { x: number; z: number; rx: number; rz: number }[] = [
  { x: 105, z: 0, rx: 140, rz: 95 }, // CPP
  { x: 330 + PORT_SHIFT, z: 0, rx: 105, rz: 85 }, // port stockyard
  { x: -60, z: 80, rx: 32, rz: 24 }, // fuel bay
];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Road centrelines (haul road HR-1, coal haul road CHR-1), registered by the
 * layout so terrain flattens under them and vegetation keeps clear.
 */
interface RoadLine {
  pts: { x: number; z: number }[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
const roads: RoadLine[] = [];
export function registerRoadCenterline(pts: { x: number; z: number }[]) {
  roads.push({
    pts,
    minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)),
    maxZ: Math.max(...pts.map((p) => p.z)),
  });
}

export function distToRoad(x: number, z: number): number {
  let best = Infinity;
  for (const r of roads) {
    // Skip a road whose bounding box is already farther than the best hit.
    const bx = Math.max(r.minX - x, 0, x - r.maxX);
    const bz = Math.max(r.minZ - z, 0, z - r.maxZ);
    if (bx * bx + bz * bz >= best) continue;
    const pts = r.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1), 0, 1);
      const dx = a.x + abx * t - x;
      const dz = a.z + abz * t - z;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

/** Normalised elliptical distance from pit centre (1 = crest). */
export function pitD(x: number, z: number) {
  const dx = (x - PIT.cx) / PIT.rx;
  const dz = (z - PIT.cz) / PIT.rz;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Smooth (ramp) profile through the pit: 0 at crest, -depth at floor. */
export function pitSmooth(x: number, z: number) {
  const t = clamp((1 - pitD(x, z)) / (1 - PIT.floorD), 0, 1);
  return -PIT_DEPTH * t;
}

/** Deterministic smooth value noise in [0, 1]. */
function hash2(i: number, j: number) {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export function vnoise(x: number, z: number) {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j);
  const b = hash2(i + 1, j);
  const c = hash2(i, j + 1);
  const d = hash2(i + 1, j + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * Terraced pit with as-mined irregularity: each bench crest wanders a little,
 * faces are rough, and a safety windrow (bund) runs along every crest.
 */
function pitTerraced(x: number, z: number) {
  const t = clamp((1 - pitD(x, z)) / (1 - PIT.floorD), 0, 1);
  if (t >= 1) return -PIT_DEPTH + (vnoise(x * 0.08, z * 0.08) - 0.5) * 0.5;
  const s = t * PIT.benches;
  const idx = Math.floor(s);
  const f = s - idx;
  const ang = Math.atan2((z - PIT.cz) / PIT.rz, (x - PIT.cx) / PIT.rx);
  const wobble = (vnoise(ang * 7 + idx * 3.1, idx * 1.7) - 0.5) * 0.14 + (vnoise(ang * 31, idx * 5.3) - 0.5) * 0.05;
  const crest = 0.62 + wobble;
  const drop = smoothstep(crest, 1.0, f);
  const face = drop * (1 - drop) * 4; // 0 on bench tops, 1 mid-face
  const rough = (vnoise(x * 0.32, z * 0.32 + idx * 9) - 0.5) * 1.6 * face;
  const windrow = idx > 0 || f < crest ? 1.05 * Math.exp(-(((f - (crest - 0.07)) / 0.045) ** 2)) : 0;
  const scuff = (vnoise(x * 0.12, z * 0.12) - 0.5) * 0.35 * (1 - face);
  return -PIT.benchH * (idx + drop) + rough + windrow + scuff;
}

/** Weight of the haul ramp cut: straight radial ramp on the +x side of the pit. */
export function rampWeight(x: number, z: number) {
  if (x < PIT.cx + PIT.rx * PIT.floorD - 6) return 0;
  return smoothstep(PIT.rampHalfWidth + 4, PIT.rampHalfWidth, Math.abs(z - PIT.cz));
}

function rolling(x: number, z: number) {
  return (
    2.6 * Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.014 - 0.4) +
    1.4 * Math.sin(x * 0.027 - z * 0.019) +
    0.6 * Math.sin(x * 0.061 + z * 0.047) +
    2.2
  );
}

/** 0 where terrain must be flat (pads, road, pit surroundings), 1 in natural ground. */
function naturalMask(x: number, z: number) {
  let m = 1;
  for (const p of PADS) {
    const dx = (x - p.x) / p.rx;
    const dz = (z - p.z) / p.rz;
    m = Math.min(m, smoothstep(1.0, 1.35, Math.sqrt(dx * dx + dz * dz)));
  }
  m = Math.min(m, smoothstep(1.0, 1.25, pitD(x, z)));
  if (roads.length) m = Math.min(m, smoothstep(9, 26, distToRoad(x, z)));
  return m;
}

export function heightAt(x: number, z: number): number {
  // River channel on the east side.
  const bank = smoothstep(RIVER.x0 - 30, RIVER.x0 + 25, x);
  let h: number;
  const d = pitD(x, z);
  if (d < 1) {
    const terr = pitTerraced(x, z);
    const w = rampWeight(x, z);
    h = terr * (1 - w) + pitSmooth(x, z) * w;
    // Dewatering sump: bowl cut into the floor.
    const sd = Math.hypot(x - SUMP.x, z - SUMP.z) / SUMP.r;
    if (sd < 1) h -= SUMP.depth * smoothstep(1, 0.45, sd);
  } else {
    // Rolling ground with micro-relief (hummocks, drainage lines) away from pads and roads.
    const micro = (vnoise(x * 0.07, z * 0.07) - 0.5) * 1.4 + (vnoise(x * 0.23, z * 0.23) - 0.5) * 0.45;
    h = (rolling(x, z) + micro) * naturalMask(x, z);
  }
  return h * (1 - bank) + RIVER.bedY * bank;
}

/** Surface normal by central differences. */
export function normalAt(x: number, z: number): [number, number, number] {
  const e = 0.75;
  const hx = heightAt(x + e, z) - heightAt(x - e, z);
  const hz = heightAt(x, z + e) - heightAt(x, z - e);
  const nx = -hx / (2 * e);
  const nz = -hz / (2 * e);
  const l = Math.hypot(nx, 1, nz);
  return [nx / l, 1 / l, nz / l];
}

export const TERRAIN_BOUNDS = { minX: -520, maxX: 620 + PORT_SHIFT, minZ: -330, maxZ: 330 };
