/**
 * Vehicles glide between GPS fixes instead of jumping.
 * Run: node --import tsx apps/console/test/glide.test.mts
 */
import * as THREE from 'three';
import { Glide } from '../src/twin/glide';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra)}` : ''}`);
  if (!cond) failed++;
};

// A truck at 15 m/s with a fix every 2 s, drawn at 60 frames a second.
const g = new Glide();
const out = new THREE.Vector3();
const fix = new THREE.Vector3();
let maxStep = 0;
let prev: THREE.Vector3 | null = null;
const steps: number[] = [];
for (let f = 0; f <= 60 * 30; f++) {
  const t = f / 60;
  fix.set(Math.floor(t / 2) * 2 * 15, 0, 0); // newest fix, updated every 2 s
  const moving = g.step('DT-21', fix, t, out);
  if (prev && t > 6) {
    const d = out.distanceTo(prev);
    maxStep = Math.max(maxStep, d);
    steps.push(d);
  }
  prev = out.clone();
  if (t > 6 && f % 600 === 0) ok(moving, `gliding at ${t} s`);
}
ok(maxStep < 0.5, `no jumps: at most ${maxStep.toFixed(2)} m a frame (15 m/s ÷ 60 = 0.25)`, maxStep);
const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
ok(Math.abs(mean - 0.25) < 0.02, `an even pace: ${mean.toFixed(3)} m a frame on average`, mean);
ok(out.x > 28 * 15 - 31 && out.x <= 30 * 15, `about one fix behind the newest (${out.x.toFixed(0)} m vs ${fix.x} m)`, out.x);
const d = g.direction('DT-21');
ok(d && Math.abs(d.x - 1) < 1e-6, 'faces the way it travels', d);

// Every frame (the simulator): drawn as it comes.
const s = new Glide();
let lag = 0;
for (let f = 0; f < 120; f++) {
  fix.set(f * 0.25, 0, 0);
  s.step('HT-01', fix, f / 60, out);
  lag = Math.max(lag, fix.x - out.x);
}
ok(lag < 1e-9, 'a continuous feed is not delayed', lag);

// A big jump (a new place, a bad fix) is not animated.
const j = new Glide();
j.step('X', fix.set(0, 0, 0), 0, out);
j.step('X', fix.set(10, 0, 0), 2, out);
j.step('X', fix.set(5000, 0, 0), 4, out);
ok(out.x === 5000, 'a jump of kilometres is not animated', out.x);

// Stopped: stays at its last fix.
const st = new Glide();
st.step('Y', fix.set(0, 0, 0), 0, out);
st.step('Y', fix.set(30, 0, 0), 2, out);
st.step('Y', fix.set(30, 0, 0), 20, out);
ok(out.x === 30, 'stops at its last fix', out.x);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
