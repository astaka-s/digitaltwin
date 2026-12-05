import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Generic 6×4 cab-over road tipper (~30 t payload), the contractor coal-haul
 * truck class. Not a specific manufacturer's model. Authored at real-world
 * dimensions (8.6 m long, 2.5 m wide, 3.3 m to the cab roof) and drawn at the
 * same TRUCK_SCALE as the mine fleet, so it reads clearly smaller than a mine
 * haul truck.
 * Truck-local space: +x forward, +z left, origin at ground under the centre.
 */

type G = THREE.BufferGeometry;

const bx = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (r0: number, r1: number, h: number, seg: number) => new THREE.CylinderGeometry(r0, r1, h, seg);

function merge(parts: G[]) {
  const clean = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    if (g.attributes.uv) g.deleteAttribute('uv');
    return g;
  });
  return mergeGeometries(clean)!;
}

/** Road-dust gradient in vertex colours: dusty near the wheels, clean above. */
function dust(g: G, ground: number, clean: number, strength: number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.smoothstep(p.getY(i), ground, clean);
    const k = 1 - strength * (1 - t);
    c[i * 3] = k * (1 - 0.03 * (1 - t));
    c[i * 3 + 1] = k * (1 - 0.08 * (1 - t));
    c[i * 3 + 2] = k * (1 - 0.18 * (1 - t));
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

const R = 0.53; // tyre radius
const W = 0.3; // tyre width

function tyre(x: number, z: number) {
  const segs = 20;
  const parts: G[] = [cyl(R - 0.04, R - 0.04, W, segs).rotateX(Math.PI / 2)];
  for (let i = 0; i < segs; i++) {
    parts.push(new THREE.BoxGeometry(0.09, 0.05, W * 0.9).translate(0, R - 0.02, 0).rotateZ((i / segs) * Math.PI * 2));
  }
  return merge(parts).translate(x, R, z);
}

function rim(x: number, z: number) {
  const face = z > 0 ? 1 : -1;
  return merge([
    cyl(R * 0.6, R * 0.6, W * 1.02, 14).rotateX(Math.PI / 2),
    cyl(R * 0.22, R * 0.26, 0.1, 10)
      .rotateX(Math.PI / 2)
      .translate(0, 0, face * (W / 2 + 0.03)),
  ]).translate(x, R, z);
}

// Axle stations.
const FRONT_X = 2.95;
const REAR_X = [-1.05, -2.4];
// Tipping body: floor, extents and rear hinge.
const BODY_X0 = -3.55;
const BODY_X1 = 2.0;
const BODY_Y = 1.42;
const BODY_H = 1.35;
const BODY_W = 2.45;
export const TIPPER_HINGE = new THREE.Vector3(BODY_X0 + 0.15, BODY_Y - 0.05, 0);

export function tipperParts() {
  // ── Chassis, running gear, guards (dark) ───────────────────────────────
  const chassis = merge([
    bx(7.6, 0.28, 0.16, -0.35, 0.98, 0.48),
    bx(7.6, 0.28, 0.16, -0.35, 0.98, -0.48),
    ...[-3.4, -1.7, 0, 1.6, 3.2].map((x) => bx(0.12, 0.22, 0.96, x, 0.98, 0)),
    cyl(0.11, 0.11, 2.0, 8)
      .rotateX(Math.PI / 2)
      .translate(FRONT_X, R, 0), // axles
    ...REAR_X.map((x) =>
      cyl(0.14, 0.14, 2.1, 8)
        .rotateX(Math.PI / 2)
        .translate(x, R, 0),
    ),
    ...REAR_X.map((x) =>
      cyl(0.24, 0.24, 0.42, 10)
        .rotateX(Math.PI / 2)
        .translate(x, R, 0),
    ), // diffs
    bx(0.2, 0.18, 2.3, -3.95, 0.62, 0), // rear underrun bar
    bx(2.9, 0.06, 0.62, -1.72, 1.2, 1.0), // rear mudguards (shared over tandem)
    bx(2.9, 0.06, 0.62, -1.72, 1.2, -1.0),
    bx(0.7, 0.05, 0.5, FRONT_X, 1.18, 1.05), // front wing liners
    bx(0.7, 0.05, 0.5, FRONT_X, 1.18, -1.05),
    cyl(0.32, 0.32, 1.15, 14)
      .rotateZ(Math.PI / 2)
      .translate(1.05, 0.95, 0.84), // fuel tank
    bx(0.6, 0.45, 0.42, 1.05, 0.95, -0.86), // battery box
    // Hydraulic tipping ram (front-of-body telescopic cylinder).
    cyl(0.12, 0.12, 0.9, 10).translate(2.05, 1.05, 0),
  ]);
  dust(chassis, 0.4, 1.6, 0.3);

  // ── Cab (cab-over, raked windscreen). Instance colour sets the livery. ──
  const shell = new THREE.BoxGeometry(2.05, 2.05, 2.45, 2, 2, 2);
  const sp = shell.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const y = sp.getY(i);
    // Rake the upper front back and round the roof edge slightly.
    if (x > 0 && y > 0) sp.setX(i, x - 0.18 * (y / 1.025));
  }
  shell.computeVertexNormals();
  shell.translate(3.55, 2.27, 0);
  const cab = merge([
    shell,
    bx(1.75, 0.35, 2.3, 3.4, 3.42, 0), // roof deflector base
    bx(0.25, 0.7, 2.45, 4.53, 1.0, 0), // lower front panel
    bx(0.55, 0.85, 0.08, 3.55, 1.35, 1.24), // steps / skirts
    bx(0.55, 0.85, 0.08, 3.55, 1.35, -1.24),
    bx(0.95, 0.06, 0.55, FRONT_X, 1.42, 1.05), // front wings
    bx(0.95, 0.06, 0.55, FRONT_X, 1.42, -1.05),
  ]);
  dust(cab, 0.9, 2.6, 0.32);

  // Windscreen follows the cab rake (front face leans back 0.18 m over the top half).
  const glass = merge([
    new THREE.BoxGeometry(0.05, 0.92, 2.15).rotateZ(0.17).translate(4.5, 2.78, 0),
    bx(0.9, 0.7, 0.05, 3.7, 2.8, 1.235),
    bx(0.9, 0.7, 0.05, 3.7, 2.8, -1.235),
  ]);

  const trim = merge([
    bx(0.06, 0.55, 1.5, 4.55, 1.85, 0), // grille
    bx(0.3, 0.28, 2.5, 4.62, 0.72, 0), // bumper
    bx(0.06, 0.12, 2.2, 4.42, 3.15, 0), // sun visor
    bx(0.05, 0.42, 0.18, 4.25, 2.75, 1.5), // mirror heads
    bx(0.05, 0.42, 0.18, 4.25, 2.75, -1.5),
    bx(0.3, 0.04, 0.04, 4.3, 2.95, 1.38), // mirror arms
    bx(0.3, 0.04, 0.04, 4.3, 2.95, -1.38),
    cyl(0.07, 0.07, 1.6, 8).translate(2.35, 2.65, -1.0), // exhaust stack behind cab
  ]);

  const lights = merge([bx(0.06, 0.16, 0.38, 4.64, 0.95, 0.88), bx(0.06, 0.16, 0.38, 4.64, 0.95, -0.88), bx(0.04, 0.08, 1.2, 4.32, 3.62, 0)]);
  const tail = merge([bx(0.05, 0.12, 0.3, -4.06, 0.8, 1.0), bx(0.05, 0.12, 0.3, -4.06, 0.8, -1.0)]);

  const wheels = merge([tyre(FRONT_X, 1.03), tyre(FRONT_X, -1.03), ...REAR_X.flatMap((x) => [tyre(x, 0.74), tyre(x, 1.06), tyre(x, -0.74), tyre(x, -1.06)])]);
  const rims = merge([rim(FRONT_X, 1.03), rim(FRONT_X, -1.03), ...REAR_X.flatMap((x) => [rim(x, 1.06), rim(x, -1.06)])]);

  // ── Tipping body: box with side ribs, top rails, headboard, tailgate ─────
  const L = BODY_X1 - BODY_X0;
  const cx = (BODY_X0 + BODY_X1) / 2;
  const t = 0.07;
  const ribs: G[] = [];
  for (const z of [BODY_W / 2 + 0.04, -BODY_W / 2 - 0.04])
    for (let i = 0; i < 6; i++) ribs.push(bx(0.08, BODY_H - 0.1, 0.06, BODY_X0 + 0.45 + i * ((L - 0.9) / 5), BODY_Y + BODY_H / 2, z));
  const body = merge([
    bx(L, 0.14, BODY_W, cx, BODY_Y, 0), // floor
    bx(L, 0.18, 0.5, cx, BODY_Y - 0.14, 0.62), // longitudinal sub-frame
    bx(L, 0.18, 0.5, cx, BODY_Y - 0.14, -0.62),
    bx(L, BODY_H, t, cx, BODY_Y + BODY_H / 2, BODY_W / 2),
    bx(L, BODY_H, t, cx, BODY_Y + BODY_H / 2, -BODY_W / 2),
    bx(L + 0.05, 0.1, 0.14, cx, BODY_Y + BODY_H, BODY_W / 2 + 0.02), // top rails
    bx(L + 0.05, 0.1, 0.14, cx, BODY_Y + BODY_H, -BODY_W / 2 - 0.02),
    bx(0.1, BODY_H + 0.35, BODY_W + 0.04, BODY_X1, BODY_Y + (BODY_H + 0.35) / 2, 0), // headboard
    bx(0.55, 0.06, BODY_W, BODY_X1 + 0.25, BODY_Y + BODY_H + 0.33, 0), // cab-protector lip
    bx(0.09, BODY_H - 0.05, BODY_W - 0.05, BODY_X0, BODY_Y + BODY_H / 2, 0), // tailgate
    ...ribs,
  ]);
  dust(body, 1.3, 2.9, 0.36);

  // Coal heap: low ridge inside the body, top a little above the rails.
  const heap = new THREE.BoxGeometry(L - 0.35, 1, BODY_W - 0.2, 6, 1, 4);
  const hp = heap.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < hp.count; i++) {
    if (hp.getY(i) > 0) {
      const x = hp.getX(i) / ((L - 0.35) / 2);
      const z = hp.getZ(i) / ((BODY_W - 0.2) / 2);
      const crown = (1 - x * x * 0.6) * (1 - z * z * 0.85);
      hp.setY(i, -0.5 + 0.55 + 0.6 * crown + (((i * 17) % 5) / 5 - 0.5) * 0.08);
    }
  }
  heap.computeVertexNormals();
  heap.translate(cx - 0.05, BODY_Y + BODY_H - 0.55, 0);

  return { chassis, cab, glass, trim, lights, tail, wheels, rims, body, load: heap, beacon: new THREE.SphereGeometry(0.14, 8, 6).translate(3.2, 3.72, 0.7) };
}

/** Coal heap base (truck-local), for scaling the heap with payload. */
export const TIPPER_LOAD_BASE = new THREE.Vector3((BODY_X0 + BODY_X1) / 2, BODY_Y + 0.07, 0);
