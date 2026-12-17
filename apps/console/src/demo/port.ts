import { JETTY } from '../data/siteLayout';
import { headingOfYaw } from './machines';

/**
 * How the demo's barges and harbour tug move at the jetty. A barge steams to
 * the loading berth, waits at the mooring, or leaves along the coast with the
 * tug alongside; the tug otherwise holds station. Positions are jetty-local
 * (x out along the trestle from the shiploader, z to its right). The simulator
 * reports this motion as GNSS; the 3D port draws the reported positions.
 */

export const BARGE_L = 78;
export const BERTH = { x: 40, z: -2 };
export const MOORING = { x: 52, z: 92 };
export const TUG_HOME = { x: 76, z: -50 };
/** Barges lie along local z (parallel to the head face) and leave that way, along the coast. */
export const DEPART = { x: BERTH.x + 30, z: -650 };

export type BargeStatus = 'loading' | 'departing' | 'waiting';

export interface Mover {
  x: number;
  z: number;
  /** Jetty-local yaw (radians about the vertical, +x forward). */
  yaw: number;
  /** Speed over ground, m/s. */
  speed: number;
}

/** Where a barge starts: the first at the berth, the others at the mooring. */
export const bargeStart = (i: number): Mover => ({ ...(i === 0 ? BERTH : MOORING), yaw: Math.PI / 2, speed: 0 });
export const tugStart = (): Mover => ({ ...TUG_HOME, yaw: 0, speed: 0 });

/** One barge step. Barges are towed bow first along -z and do not turn. */
export function stepBarge(b: Mover, status: BargeStatus, dt: number) {
  const target = status === 'loading' ? BERTH : status === 'departing' ? DEPART : MOORING;
  const sp = status === 'departing' ? 4 : 2.5;
  const x0 = b.x;
  const z0 = b.z;
  const dx = target.x - b.x;
  const dz = target.z - b.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.05) {
    const step = Math.min(d, sp * dt);
    b.x += (dx / d) * step;
    b.z += (dz / d) * step;
  }
  b.speed = dt > 0 ? Math.hypot(b.x - x0, b.z - z0) / dt : 0;
  if (status === 'waiting' && b.z < -400) {
    // Back from the anchorage after a departure (the demo skips the trip).
    b.x = MOORING.x + 20;
    b.z = MOORING.z + 180;
    b.speed = 0;
  }
}

/** One tug step: escort the departing barge (alongside its stern quarter), else hold station. */
export function stepTug(t: Mover, departing: Mover | undefined, dt: number) {
  const tx = departing ? departing.x : TUG_HOME.x;
  const tz = departing ? departing.z + BARGE_L / 2 + 14 : TUG_HOME.z;
  const dx = tx - t.x;
  const dz = tz - t.z;
  const d = Math.hypot(dx, dz);
  t.speed = 0;
  if (d > 1) {
    const step = Math.min(d, 5 * dt);
    t.x += (dx / d) * step;
    t.z += (dz / d) * step;
    t.speed = dt > 0 ? step / dt : 0;
    // Turn towards the course, the short way round.
    const want = Math.atan2(-dz, dx);
    const diff = Math.atan2(Math.sin(want - t.yaw), Math.cos(want - t.yaw));
    t.yaw += diff * Math.min(1, dt * 3);
  }
}

/** Jetty-local position → scene metres (x east, z south). */
export const portToScene = (x: number, z: number) => JETTY.toScene(x, z);

/** Scene metres → jetty-local position. */
export function sceneToPort(sx: number, sz: number) {
  const dx = sx - JETTY.end.x;
  const dz = sz - JETTY.end.z;
  return { x: dx * JETTY.dir.x + dz * JETTY.dir.z, z: dx * Math.sin(JETTY.yaw) + dz * Math.cos(JETTY.yaw) };
}

/** Compass heading of a jetty-local yaw. */
export const portHeading = (yaw: number) => headingOfYaw(JETTY.yaw + yaw);
/** Jetty-local yaw of a compass heading. */
export const portYawOfHeading = (deg: number) => Math.atan2(Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)) - JETTY.yaw;
