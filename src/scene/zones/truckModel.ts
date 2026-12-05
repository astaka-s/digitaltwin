import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Generic ~90 t rigid-frame haul truck (not a specific manufacturer's model).
 * Truck-local space: +x forward, +z left, origin at ground contact under the
 * truck's centre. Painted parts carry a vertex-colour dust gradient (clean
 * paint up top, road dust toward the wheels) that multiplies the material.
 */

type G = THREE.BufferGeometry;

/**
 * Model is authored at ~90 t-class dimensions; the fleet is drawn at this scale
 * (~6.3 m long, 3.7 m wide, 4.6 m tall: a mid-size rigid truck) so it reads
 * right against the 8 m benches and 14 m ramp of this pit.
 */
export const TRUCK_SCALE = 0.62;

const at = (geo: G, x: number, y: number, z: number) => geo.translate(x, y, z);
const bx = (w: number, h: number, d: number, x: number, y: number, z: number) => at(new THREE.BoxGeometry(w, h, d), x, y, z);
const cy = (r0: number, r1: number, h: number, seg: number) => new THREE.CylinderGeometry(r0, r1, h, seg);

function merge(parts: G[]) {
  const clean = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    if (g.attributes.uv) g.deleteAttribute('uv');
    return g;
  });
  return mergeGeometries(clean)!;
}

/** Dust gradient: dark/tan near ground, clean above `clean` metres. */
function dust(g: G, ground = 1.2, clean = 4.6, strength = 0.42) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.smoothstep(p.getY(i), ground, clean);
    const k = 1 - strength * (1 - t);
    // Dust is warm tan, not grey: keep red a bit higher than blue.
    c[i * 3] = k * (1 - 0.02 * (1 - t));
    c[i * 3 + 1] = k * (1 - 0.06 * (1 - t));
    c[i * 3 + 2] = k * (1 - 0.14 * (1 - t));
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function tyre(x: number, z: number, r = 1.35, w = 0.95) {
  const segs = 28;
  const parts: G[] = [cy(r - 0.07, r - 0.07, w, segs).rotateX(Math.PI / 2)];
  // Chevron tread lugs around the circumference.
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const lug = new THREE.BoxGeometry(0.2, 0.12, w * 0.46);
    lug.translate(0, r - 0.04, (i % 2 ? 1 : -1) * w * 0.22);
    lug.rotateZ(a);
    parts.push(lug);
  }
  // Sidewall bulge.
  for (const sz of [-1, 1]) parts.push(new THREE.TorusGeometry(r - 0.32, 0.2, 6, segs).translate(0, 0, sz * (w / 2 - 0.12)));
  return merge(parts).translate(x, r, z);
}

function rim(x: number, z: number, outer: boolean, r = 1.35, w = 0.95) {
  const side = z > 0 ? 1 : -1;
  const face = (outer ? 1 : -1) * side;
  const parts: G[] = [
    cy(r * 0.56, r * 0.56, w * 0.98, 16).rotateX(Math.PI / 2),
    cy(r * 0.3, r * 0.34, 0.25, 12).rotateX(Math.PI / 2).translate(0, 0, face * (w / 2 + 0.05)), // hub
  ];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    parts.push(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 6).rotateX(Math.PI / 2).translate(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42, face * (w / 2 + 0.02)));
  }
  return merge(parts).translate(x, r, z);
}

export function truckParts() {
  // ── Frame & running gear (dark steel) ───────────────────────────────────
  const chassis = merge([
    bx(9.0, 0.7, 0.42, -0.4, 1.95, 1.05),
    bx(9.0, 0.7, 0.42, -0.4, 1.95, -1.05),
    bx(0.5, 0.5, 2.5, 2.8, 1.9, 0),
    bx(0.5, 0.5, 2.5, -1.2, 1.9, 0),
    at(cy(0.42, 0.42, 4.6, 12).rotateX(Math.PI / 2), -2.9, 1.35, 0), // rear axle housing
    at(cy(0.55, 0.62, 1.2, 12).rotateX(Math.PI / 2), -2.9, 1.35, 0), // differential
    at(cy(0.18, 0.18, 1.6, 8).rotateZ(0.35), 3.2, 2.35, 1.3), // front suspension struts
    at(cy(0.18, 0.18, 1.6, 8).rotateZ(0.35), 3.2, 2.35, -1.3),
    at(cy(0.2, 0.2, 2.0, 8).rotateZ(-0.6), -3.4, 2.4, 0.9), // rear struts
    at(cy(0.2, 0.2, 2.0, 8).rotateZ(-0.6), -3.4, 2.4, -0.9),
    bx(1.1, 1.6, 0.5, 4.85, 2.4, 0), // front bumper/radiator guard
    bx(0.5, 1.1, 5.0, 4.8, 1.9, 0),
    bx(2.2, 1.0, 0.9, 0.4, 2.0, 2.1), // fuel tank
    bx(2.0, 0.9, 0.8, 0.4, 2.0, -2.1), // hydraulic tank
    bx(0.6, 0.45, 0.7, -2.0, 2.55, 2.05), // mud guards rear
    bx(0.6, 0.45, 0.7, -2.0, 2.55, -2.05),
  ]);
  dust(chassis, 1.0, 3.2, 0.25);

  // ── Painted body: hood, deck, cab, fenders, ladder (yellow) ─────────────
  const ladder: G[] = [];
  for (let i = 0; i < 7; i++) ladder.push(bx(0.08, 0.05, 1.0, 5.25 - i * 0.12, 1.25 + i * 0.42, 1.55));
  ladder.push(at(cy(0.04, 0.04, 3.4, 5).rotateZ(0.28), 4.9, 2.6, 2.05), at(cy(0.04, 0.04, 3.4, 5).rotateZ(0.28), 4.9, 2.6, 1.05));
  const rails: G[] = [];
  for (const z of [3.05, -3.05]) {
    rails.push(bx(2.6, 0.06, 0.06, 3.5, 5.35, z), bx(2.6, 0.06, 0.06, 3.5, 4.85, z));
    for (const x of [2.3, 3.5, 4.7]) rails.push(bx(0.06, 1.0, 0.06, x, 4.85, z));
  }
  rails.push(bx(0.06, 0.06, 6.1, 4.75, 5.35, 0));
  const body = merge([
    bx(2.7, 1.75, 2.6, 3.5, 3.3, 0), // engine hood
    bx(2.5, 0.12, 2.5, 3.55, 4.24, 0), // hood top (slight overhang)
    bx(2.7, 0.22, 6.2, 3.5, 4.3, 0), // upper deck
    bx(1.85, 1.95, 1.95, 3.2, 5.4, -1.95), // cab
    bx(1.95, 0.12, 2.05, 3.2, 6.42, -1.95), // cab roof
    bx(2.4, 1.15, 1.5, 3.7, 3.05, 2.35), // fender / air cleaners
    bx(2.4, 1.15, 1.5, 3.7, 3.05, -2.35),
    at(cy(0.32, 0.32, 1.25, 10).rotateX(Math.PI / 2), 4.1, 3.85, 2.45), // air cleaner canisters
    at(cy(0.32, 0.32, 1.25, 10).rotateX(Math.PI / 2), 4.1, 3.85, -2.45),
    ...ladder,
    ...rails,
  ]);
  dust(body, 1.6, 5.0, 0.38);

  // ── Dump body: V-bottom with side ribs and cab canopy (yellow, dirtier) ─
  const ribs: G[] = [];
  for (const z of [2.92, -2.92]) for (let i = 0; i < 5; i++) ribs.push(bx(0.18, 2.5, 0.16, -4.1 + i * 1.55, 4.15, z));
  for (let i = 0; i < 4; i++) ribs.push(bx(0.2, 0.3, 5.8, -3.8 + i * 1.7, 2.75, 0)); // floor stiffeners
  const floor = new THREE.BoxGeometry(7.4, 0.32, 5.6);
  // Sloped floor: lift the rear lip ("ducktail") by skewing vertices.
  const fp = floor.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < fp.count; i++) if (fp.getX(i) < 0) fp.setY(i, fp.getY(i) + (-fp.getX(i) / 3.7) * 0.55);
  floor.translate(-1.0, 2.95, 0);
  const bed = merge([
    floor,
    bx(7.4, 2.5, 0.25, -1.0, 4.15, 2.78),
    bx(7.4, 2.5, 0.25, -1.0, 4.15, -2.78),
    bx(0.3, 3.1, 5.8, 2.7, 4.45, 0), // headboard
    bx(2.7, 0.22, 6.0, 3.9, 6.95, 0), // canopy over cab
    bx(0.25, 2.5, 5.8, 2.6, 5.75, 0),
    bx(7.5, 0.22, 0.42, -1.0, 5.45, 2.82), // top rails
    bx(7.5, 0.22, 0.42, -1.0, 5.45, -2.82),
    ...ribs,
  ]);
  dust(bed, 2.3, 6.0, 0.5);

  const glass = merge([
    bx(0.05, 0.95, 1.7, 4.14, 5.65, -1.95), // windscreen
    bx(1.5, 0.85, 0.05, 3.15, 5.65, -0.96), // side windows
    bx(1.5, 0.85, 0.05, 3.15, 5.65, -2.94),
  ]);

  const wheels = merge([
    tyre(3.0, 2.4),
    tyre(3.0, -2.4),
    tyre(-2.9, 1.95),
    tyre(-2.9, 3.0),
    tyre(-2.9, -1.95),
    tyre(-2.9, -3.0),
  ]);
  const rims = merge([
    rim(3.0, 2.4, true),
    rim(3.0, -2.4, true),
    rim(-2.9, 3.0, true),
    rim(-2.9, -3.0, true),
    rim(-2.9, 1.95, false),
    rim(-2.9, -1.95, false),
  ]);

  // Exhaust stacks, mirrors, radiator grille (dark parts).
  const trim = merge([
    at(cy(0.13, 0.15, 1.6, 8), 2.4, 5.15, 1.2),
    at(cy(0.13, 0.15, 1.6, 8), 2.4, 5.15, -0.6),
    bx(0.08, 0.55, 0.35, 4.75, 5.9, 3.0), // mirror heads
    bx(0.08, 0.55, 0.35, 4.75, 5.9, -3.0),
    bx(0.05, 1.3, 2.1, 4.88, 3.2, 0), // grille
  ]);

  const lights = merge([bx(0.1, 0.28, 0.5, 4.9, 4.05, 1.0), bx(0.1, 0.28, 0.5, 4.9, 4.05, -1.0), bx(0.1, 0.28, 0.5, 4.9, 4.05, 2.4), bx(0.1, 0.28, 0.5, 4.9, 4.05, -2.4)]);

  const load = new THREE.ConeGeometry(3.4, 2.2, 6, 2).rotateY(Math.PI / 6);
  const lp = load.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < lp.count; i++) {
    const y = lp.getY(i);
    if (y < 1.0 && y > -1.0) lp.setXYZ(i, lp.getX(i) * (0.9 + ((i * 37) % 7) / 30), y + (((i * 13) % 5) / 5 - 0.5) * 0.3, lp.getZ(i));
  }
  load.computeVertexNormals();
  load.scale(1.0, 1, 0.78);
  load.translate(-1.0, 4.1, 0);
  const beacon = new THREE.SphereGeometry(0.3, 10, 8).translate(2.6, 7.4, -2.5);
  return { chassis, body, glass, wheels, rims, trim, lights, bed, load, beacon };
}
