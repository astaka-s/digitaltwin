import { COAL_LOAD_POSE, LAYOUT, LOAD_POSE } from '../data/siteLayout';

/**
 * Where the demo's loading machines are and how they move: the two excavators
 * at the pit face (they swing between dig and dump, tracks still) and the
 * wheel loader at the clean coal loadout (it shuttles pile → tipper while a
 * tipper is loading). The simulator reports these as the machines' GNSS
 * readings; the 3D scene draws the same motion.
 */

/** Excavators are matched to the truck class (~0.7 of the authored ~200 t model). */
export const EX_SCALE = 0.7;

export interface ExcavatorSite {
  id: string;
  x: number;
  z: number;
  digYaw: number;
  dumpYaw: number;
  /** One dig-swing-dump-return cycle, seconds. */
  period: number;
  /** Where in the cycle it starts (0–1). */
  phase0: number;
}

const lp = LOAD_POSE.pos;
const right = { x: -LOAD_POSE.dir.z, z: LOAD_POSE.dir.x };
const rl = Math.hypot(right.x, right.z) || 1;
const ex1x = lp.x + (right.x / rl) * 11 * EX_SCALE;
const ex1z = lp.z + (right.z / rl) * 11 * EX_SCALE;
const ex1Dump = Math.atan2(-(lp.z - ex1z), lp.x - ex1x);

export const EXCAVATORS: ExcavatorSite[] = [
  { id: 'EX-01', x: ex1x, z: ex1z, dumpYaw: ex1Dump, digYaw: ex1Dump + 1.9, period: 15, phase0: 0 },
  { id: 'EX-02', x: LAYOUT.loadFace.x - 75, z: LAYOUT.loadFace.z - 35, dumpYaw: 0.6, digYaw: 2.3, period: 18, phase0: 0.4 },
];

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Upper structure and attachment at a point of the cycle (radians; yaw about the vertical, +X forward). */
export function excavatorPose(ex: ExcavatorSite, p: number) {
  if (p < 0.35) {
    // dig: boom lowers, stick crowds in, bucket curls
    const t = ease(p / 0.35);
    return { yaw: ex.digYaw, boom: lerp(0.25, -0.35, Math.sin(t * Math.PI)), stick: lerp(-0.5, -1.9, t), bucket: lerp(-0.2, -1.6, t), swinging: false };
  }
  if (p < 0.55) {
    const t = ease((p - 0.35) / 0.2);
    return { yaw: lerp(ex.digYaw, ex.dumpYaw, t), boom: lerp(0.25, 0.55, t), stick: -1.9 + t * 0.6, bucket: -1.6, swinging: true };
  }
  if (p < 0.72) {
    const t = (p - 0.55) / 0.17;
    return { yaw: ex.dumpYaw, boom: 0.55, stick: -1.3 + Math.sin(t * Math.PI) * 0.3, bucket: lerp(-1.6, 0.6, Math.min(1, t * 1.8)), swinging: false };
  }
  const t = ease((p - 0.72) / 0.28);
  return { yaw: lerp(ex.dumpYaw, ex.digYaw, t), boom: lerp(0.55, 0.25, t), stick: lerp(-1.3, -0.5, t), bucket: lerp(0.6, -0.2, t), swinging: true };
}

/** The point of an excavator's cycle at a time on the simulation clock (s). */
export const excavatorPhase = (ex: ExcavatorSite, t: number) => (((ex.phase0 + t / ex.period) % 1) + 1) % 1;

/** Compass heading (degrees from north) of a scene yaw whose forward axis is +X. */
export const headingOfYaw = (yaw: number) => ((Math.atan2(Math.cos(yaw), Math.sin(yaw)) * 180) / Math.PI + 360) % 360;
/** The scene yaw of a compass heading. */
export const yawOfHeading = (deg: number) => Math.atan2(Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180));

// ───────────────────────── wheel loader ─────────────────────────

/** Where the loader fills its bucket (pile toe) and where it dumps (beside the tipper). */
function loaderStations() {
  const L = COAL_LOAD_POSE;
  let side = { x: -L.dir.z, z: L.dir.x };
  const sl = Math.hypot(side.x, side.z) || 1;
  side = { x: side.x / sl, z: side.z / sl };
  const c = LAYOUT.cleanStockpile;
  if (side.x * (c.x - L.pos.x) + side.z * (c.z - L.pos.z) < 0) side = { x: -side.x, z: -side.z };
  const truck = { x: L.pos.x + side.x * 4.6, z: L.pos.z + side.z * 4.6 };
  const tx = truck.x - c.x;
  const tz = truck.z - c.z;
  const tl = Math.hypot(tx, tz) || 1;
  const pile = { x: c.x + (tx / tl) * 32.5, z: c.z + (tz / tl) * 32.5 };
  return { pile, truck };
}
export const LOADER_STATIONS = loaderStations();

/** One load: back out of the pile, swing round to the truck's flank, dump, and back. Seconds. */
export const LOADER_CYCLE = 5.5;

/**
 * The loader at a point of its cycle (0 at the pile, 0.5 at the truck):
 * where it is (site metres; the ground height is the caller's), which way its body faces (yaw, +X forward), and how far from
 * the pile it is (u, 0–1, for the arms).
 */
export function loaderPose(phase: number) {
  const { pile, truck } = LOADER_STATIONS;
  const ph = ((phase % 1) + 1) % 1;
  const u = (1 - Math.cos(ph * Math.PI * 2)) / 2;
  const dx = truck.x - pile.x;
  const dz = truck.z - pile.z;
  const len = Math.hypot(dx, dz) || 1;
  const arc = Math.sin(u * Math.PI) * 7;
  const x = pile.x + dx * u + (-dz / len) * arc;
  const z = pile.z + dz * u + (dx / len) * arc;
  const smooth = (e0: number, e1: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const yaw = Math.atan2(-dz, dx) + Math.PI * (1 - smooth(0.15, 0.85, u));
  return { x, z, yaw, u, ph };
}

/** How far from the pile (0–1) a position is, along the pile → truck line: for drawing the arms from a reported position. */
export function loaderProgress(x: number, z: number) {
  const { pile, truck } = LOADER_STATIONS;
  const dx = truck.x - pile.x;
  const dz = truck.z - pile.z;
  const l2 = dx * dx + dz * dz || 1;
  return Math.min(1, Math.max(0, ((x - pile.x) * dx + (z - pile.z) * dz) / l2));
}
