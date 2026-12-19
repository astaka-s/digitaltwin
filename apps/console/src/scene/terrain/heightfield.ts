/**
 * Site heightfield: the real elevation model (terrain/siteData.ts) with the
 * mine's earthworks applied on top: the benched open pit cut into the surveyed
 * crest outline, roads graded to smooth profiles and flat working pads. Every
 * placed asset queries `heightAt`, and the terrain mesh is generated from the
 * same function, so geometry sits exactly on the rendered ground.
 *
 * Scene units are metres in the floating-origin frame (see core/geo.ts);
 * y = 0 is the CPP pad level.
 */
import { SITE_ORIGIN } from '../core/geo';
import { SITE_POINTS } from '../../data/sitePoints';
import { demAt, site } from './siteData';
import { survey, surveyAt } from './survey';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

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

export const TERRAIN_BOUNDS = { ...site().bounds };

// ── Vertical datum and sea ───────────────────────────────────────────────

const SURVEY = survey();
const _s = { h: 0, w: 0 };
/** How much the ground survey decides the ground here (0 without one). */
export const surveyWeight = (x: number, z: number) => (SURVEY ? surveyAt(SURVEY, x, z, _s).w : 0);
/** Ground elevation above sea level: the survey where it has data, the online elevation elsewhere. */
function elevAt(x: number, z: number) {
  const e = demAt(x, z);
  if (!SURVEY) return e;
  surveyAt(SURVEY, x, z, _s);
  return _s.w > 0 ? e + (_s.h - e) * _s.w : e;
}

const CPP = SITE_POINTS.cpp;
/** Mean ground elevation over the CPP pad: scene y = 0. */
const DATUM = (() => {
  let sum = 0;
  let n = 0;
  for (let dx = -120; dx <= 120; dx += 20) for (let dz = -80; dz <= 80; dz += 20) ((sum += elevAt(CPP.x + dx, CPP.z + dz)), n++);
  return Math.round((sum / n) * 10) / 10;
})();
SITE_ORIGIN.elevation = DATUM;

/** Sea level in scene y. */
export const SEA_Y = -DATUM;

/**
 * The elevation source has no bathymetry (the sea reads 0 m), so the seabed is
 * modelled: it shelves away from the coastline, found per DEM column scanning
 * south from the land.
 */
const coastZ = (() => {
  const d = site();
  const out = new Float32Array(d.demW).fill(Infinity);
  for (let i = 0; i < d.demW; i++) {
    for (let j = Math.floor((12000 - d.bounds.minZ) / d.cell); j < d.demH; j++) {
      if (d.dem[j * d.demW + i] <= 0.3) {
        out[i] = d.bounds.minZ + (j + 0.5) * d.cell;
        break;
      }
    }
  }
  return out;
})();
function coastAt(x: number) {
  const d = site();
  return coastZ[clamp(Math.round((x - d.bounds.minX) / d.cell - 0.5), 0, d.demW - 1)];
}

/** Natural ground (or seabed) before any earthworks, scene y. */
export function groundAt(x: number, z: number) {
  const e = elevAt(x, z);
  const off = z - coastAt(x);
  if (off > -30) {
    // Beach to shelving seabed: ~1:80 out to 12 m depth.
    const bed = -1.2 - clamp(off * 0.0125, 0, 11);
    return e * smoothstep(20, -30, off) + bed * smoothstep(-30, 20, off) - DATUM;
  }
  // Land stays clear of the sea plane (the elevation data reads ~0 m on coastal flats).
  return Math.max(e, 0.6) - DATUM;
}

/** Ground before mining as the online elevation has it (the survey may show the pit already dug), scene y. */
export const originalGroundAt = (x: number, z: number) => (SURVEY ? Math.max(demAt(x, z), 0.6) - DATUM : groundAt(x, z));

// ── Open pit ─────────────────────────────────────────────────────────────

const POLY = SITE_POINTS.pit;

/** Signed distance (m) to the pit crest outline: positive inside. */
export function pitInset(x: number, z: number) {
  let best = Infinity;
  let inside = false;
  for (let i = 0, j = POLY.length - 1; i < POLY.length; j = i++) {
    const a = POLY[j];
    const b = POLY[i];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz), 0, 1);
    best = Math.min(best, Math.hypot(a.x + abx * t - x, a.z + abz * t - z));
  }
  return inside ? best : -best;
}
export const inPit = (x: number, z: number) => pitInset(x, z) > 0;

/** Crest level: upper quartile of the natural ground along the outline. */
const CREST_Y = (() => {
  const v: number[] = [];
  for (let i = 0; i < POLY.length; i++) {
    const a = POLY[i];
    const b = POLY[(i + 1) % POLY.length];
    for (let t = 0; t < 1; t += 0.01) v.push(groundAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
  }
  v.sort((p, q) => p - q);
  return Math.round(v[Math.floor(v.length * 0.75)]);
})();

/**
 * Pit design: a highwall of 10 m benches (24 m pitch: ~18 m berm + face) down
 * to the working floor, then three wide 10 m stages to the coal floor.
 */
export const PIT = {
  poly: POLY,
  crestY: CREST_Y,
  benchH: 10,
  pitch: 24,
  benches: 8,
  stagePitch: 140,
  stages: 3,
  /** Level at the foot of the highwall. */
  get floorY() {
    return this.crestY - this.benchH * this.benches;
  },
  /** Coal floor (deepest level). */
  get deepY() {
    return this.crestY - this.benchH * (this.benches + this.stages);
  },
  /** Inset at which the coal floor starts. */
  get deepInset() {
    return this.pitch * this.benches + this.stagePitch * this.stages;
  },
};
export const PIT_DEPTH = PIT.crestY - PIT.deepY;

/** Terraced pit level at inset `d`, with as-mined irregularity. */
function pitTerrace(x: number, z: number, d: number): number {
  if (d <= 0) return PIT.crestY - d * 0.9; // outside: only trims ground above the crest
  const hw = PIT.pitch * PIT.benches;
  let idx: number;
  let f: number;
  let crest: number;
  let h: number;
  if (d < hw) {
    const s = d / PIT.pitch;
    idx = Math.floor(s);
    f = s - idx;
    const wobble = (vnoise(x * 0.011 + idx * 3.1, z * 0.011 + idx * 1.7) - 0.5) * 0.16 + (vnoise(x * 0.05, z * 0.05 + idx * 5.3) - 0.5) * 0.06;
    crest = 0.7 + wobble;
    h = PIT.benchH;
  } else {
    const s = (d - hw) / PIT.stagePitch;
    idx = Math.floor(s);
    if (idx >= PIT.stages) return PIT.deepY + (vnoise(x * 0.04, z * 0.04) - 0.5) * 0.8;
    f = s - idx;
    crest = 0.9 + (vnoise(x * 0.008 + idx * 2.3, z * 0.008) - 0.5) * 0.05;
    idx += PIT.benches;
    h = PIT.benchH;
  }
  const drop = smoothstep(crest, 1.0, f);
  const face = drop * (1 - drop) * 4; // 0 on bench tops, 1 mid-face
  const rough = (vnoise(x * 0.32, z * 0.32 + idx * 9) - 0.5) * 1.8 * face;
  const windrow = 1.05 * Math.exp(-(((f - (crest - 0.035)) / 0.025) ** 2)) * (idx < PIT.benches ? 1 : 0.6);
  const scuff = (vnoise(x * 0.12, z * 0.12) - 0.5) * 0.35 * (1 - face);
  return PIT.crestY - h * (idx + drop) + rough + windrow + scuff;
}

/** Dewatering sump on the coal floor (placed by the layout). */
export const SUMP = { x: 0, z: 0, r: 16, depth: 3.5, y: 0 };
export function setSump(x: number, z: number) {
  SUMP.x = x;
  SUMP.z = z;
  SUMP.y = PIT.deepY;
}

// ── Roads: graded profiles, spatially indexed ───────────────────────────

interface Seg {
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  half: number;
}
const segs: Seg[] = [];
const CELL = 50;
const REACH = 80; // queries beyond this distance report "far"
const grid = new Map<number, number[]>();
const key = (i: number, j: number) => i * 100003 + j;

/**
 * Register a road centreline with its finished surface level `y` at every
 * point (scene y) and half-width. Terrain grades to it; vegetation keeps clear.
 */
export function registerRoad(pts: { x: number; y: number; z: number }[], halfWidth: number) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const idx = segs.push({ ax: a.x, az: a.z, ay: a.y, bx: b.x, bz: b.z, by: b.y, half: halfWidth }) - 1;
    const i0 = Math.floor((Math.min(a.x, b.x) - REACH) / CELL);
    const i1 = Math.floor((Math.max(a.x, b.x) + REACH) / CELL);
    const j0 = Math.floor((Math.min(a.z, b.z) - REACH) / CELL);
    const j1 = Math.floor((Math.max(a.z, b.z) + REACH) / CELL);
    for (let ii = i0; ii <= i1; ii++)
      for (let jj = j0; jj <= j1; jj++) {
        const k = key(ii, jj);
        let list = grid.get(k);
        if (!list) grid.set(k, (list = []));
        list.push(idx);
      }
  }
}

const hit = { d: Infinity, y: 0, half: 0 };
/** Nearest road: distance to centreline, its surface level there and its half-width. */
export function roadQuery(x: number, z: number) {
  hit.d = Infinity;
  const list = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!list) return hit;
  let best = Infinity;
  for (const i of list) {
    const s = segs[i];
    const abx = s.bx - s.ax;
    const abz = s.bz - s.az;
    const t = clamp(((x - s.ax) * abx + (z - s.az) * abz) / (abx * abx + abz * abz || 1), 0, 1);
    const dx = s.ax + abx * t - x;
    const dz = s.az + abz * t - z;
    const d = dx * dx + dz * dz;
    if (d < best) {
      best = d;
      hit.y = s.ay + (s.by - s.ay) * t;
      hit.half = s.half;
    }
  }
  hit.d = Math.sqrt(best);
  return hit;
}
export const distToRoad = (x: number, z: number) => roadQuery(x, z).d;

/**
 * Road design level along a centreline: the current surface (ground, pit,
 * pads, earlier roads) smoothed over ±`win` metres, then grade-limited to
 * `maxGrade` (cut through rises, fill dips). Register pads first.
 */
export function gradedProfile(pts: { x: number; z: number }[], win = 70, maxGrade = 0.06) {
  const n = pts.length;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const g = pts.map((p) => heightAt(p.x, p.z));
  const sm = new Array<number>(n);
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    while (hi < n && cum[hi] <= cum[i] + win) sum += g[hi++];
    while (cum[lo] < cum[i] - win) sum -= g[lo++];
    sm[i] = sum / (hi - lo);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < n; i++) sm[i] = clamp(sm[i], sm[i - 1] - maxGrade * (cum[i] - cum[i - 1]), sm[i - 1] + maxGrade * (cum[i] - cum[i - 1]));
    for (let i = n - 2; i >= 0; i--) sm[i] = clamp(sm[i], sm[i + 1] - maxGrade * (cum[i + 1] - cum[i]), sm[i + 1] + maxGrade * (cum[i + 1] - cum[i]));
  }
  return sm;
}

// ── Pads ─────────────────────────────────────────────────────────────────

export interface Pad {
  x: number;
  z: number;
  rx: number;
  rz: number;
  y: number;
}
/** Flat working pads (plant, stockyards, fuel bay). */
export const PADS: Pad[] = [];
/** Register a pad; its level defaults to the mean natural ground under it. */
export function registerPad(p: { x: number; z: number; rx: number; rz: number; y?: number }) {
  let y = p.y;
  if (y === undefined) {
    let s = 0;
    let n = 0;
    for (let u = -1; u <= 1; u += 0.25) for (let v = -1; v <= 1; v += 0.25) if (u * u + v * v <= 1) ((s += groundAt(p.x + u * p.rx, p.z + v * p.rz)), n++);
    y = Math.round((s / n) * 10) / 10;
  }
  const pad = { x: p.x, z: p.z, rx: p.rx, rz: p.rz, y };
  PADS.push(pad);
  return pad;
}
export const padD = (p: Pad, x: number, z: number) => Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz);

// ── Height ───────────────────────────────────────────────────────────────

const SHOULDER = 12;

export function heightAt(x: number, z: number): number {
  const g = groundAt(x, z);
  let h = g;
  const d = pitInset(x, z);
  if (d > -45) {
    h = Math.min(h, pitTerrace(x, z, d));
    if (d > 0) {
      const sd = Math.hypot(x - SUMP.x, z - SUMP.z) / SUMP.r;
      if (sd < 1) h -= SUMP.depth * smoothstep(1, 0.45, sd);
    }
    // A ground survey already shows the pit as it is: the modelled benches give way to it.
    if (SURVEY) h += (g - h) * surveyWeight(x, z);
  }
  for (const p of PADS) {
    const pd = padD(p, x, z);
    if (pd < 1.4) h += (p.y - h) * smoothstep(1.4, 1.0, pd);
  }
  const r = roadQuery(x, z);
  if (r.d < r.half + SHOULDER) h += (r.y - 0.05 - h) * smoothstep(r.half + SHOULDER, r.half + 1, r.d);
  return h;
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
