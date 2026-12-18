import * as THREE from 'three';

/**
 * Smooth movement between position fixes. A GPS tracker reports every few
 * seconds, so drawing each fix as it comes makes a vehicle stand still and
 * then jump. Here each object glides from where it is drawn to its newest
 * fix over the time fixes usually take to arrive, so it moves at an even
 * pace and arrives as the next fix comes in (it is drawn about one fix
 * behind). Positions updated every frame (the simulator) pass straight
 * through; a jump of more than `snapM` (a new vehicle, a bad fix) is not
 * animated.
 */

interface State {
  from: THREE.Vector3;
  to: THREE.Vector3;
  cur: THREE.Vector3;
  /** When the newest fix arrived (s). */
  at: number;
  /** When the fix before it arrived (s). */
  prev: number;
  /** How long fixes take to arrive, smoothed (s). */
  gap: number;
  /** Direction of travel, smoothed (unit, flat). */
  dir: THREE.Vector3;
  moving: boolean;
}

/** Fixes closer together than this are a continuous feed: drawn as they come. */
const CONTINUOUS_S = 0.35;
const MAX_GAP_S = 30;

export class Glide {
  private s = new Map<string, State>();
  private tmp = new THREE.Vector3();

  constructor(private snapM = 400) {}

  /**
   * The position to draw `id` at now (written to `out`), given its newest fix.
   * `now` in seconds on the wall clock. Returns whether it is gliding (fixes
   * come in steps), so the caller can turn it to face where it travels.
   */
  step(id: string, fix: THREE.Vector3, now: number, out: THREE.Vector3): boolean {
    let st = this.s.get(id);
    if (!st) {
      st = { from: fix.clone(), to: fix.clone(), cur: fix.clone(), at: now, prev: now, gap: 0, dir: new THREE.Vector3(), moving: false };
      this.s.set(id, st);
      out.copy(fix);
      return false;
    }
    if (st.to.distanceToSquared(fix) > 1e-4) {
      const interval = Math.min(MAX_GAP_S, now - st.at);
      st.prev = st.at;
      st.at = now;
      st.gap = st.gap === 0 ? interval : st.gap * 0.6 + interval * 0.4;
      st.from.copy(st.cur);
      st.to.copy(fix);
      if (st.from.distanceTo(st.to) > this.snapM) st.from.copy(st.to);
      // Travel direction from this step, on the ground plane.
      this.tmp.subVectors(st.to, st.from).setY(0);
      if (this.tmp.lengthSq() > 0.25) {
        this.tmp.normalize();
        st.dir.lengthSq() === 0 ? st.dir.copy(this.tmp) : st.dir.lerp(this.tmp, 0.6).normalize();
      }
    }
    st.moving = st.gap >= CONTINUOUS_S;
    if (!st.moving) st.cur.copy(st.to);
    else {
      const k = Math.min(1, Math.max(0, (now - st.at) / st.gap));
      st.cur.lerpVectors(st.from, st.to, k);
    }
    out.copy(st.cur);
    return st.moving;
  }

  /** The smoothed direction of travel, when it has moved (unit vector on the ground). */
  direction(id: string): THREE.Vector3 | null {
    const st = this.s.get(id);
    return st && st.dir.lengthSq() > 0 ? st.dir : null;
  }

  forget(id: string) {
    this.s.delete(id);
  }
}
