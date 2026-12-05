import * as THREE from 'three';
import { materials } from './materials';
import { box, cyl, mesh, snapToGround, strut } from './builders';

/** Site worker with or without hard hat / hi-vis (used by PPE analytics). */
export function buildWorker(compliant = true) {
  const m = materials();
  const g = new THREE.Group();
  g.add(cyl(0.11, 0.11, 0.85, m.darkCloth, 6, -0.12, 0.42, 0));
  g.add(cyl(0.11, 0.11, 0.85, m.darkCloth, 6, 0.12, 0.42, 0));
  g.add(cyl(0.22, 0.2, 0.7, compliant ? m.hiVis : m.darkCloth, 8, 0, 1.2, 0));
  const head = mesh(new THREE.SphereGeometry(0.14, 10, 8), m.skin);
  head.position.y = 1.7;
  g.add(head);
  if (compliant) {
    const hat = mesh(new THREE.SphereGeometry(0.17, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.camHousing);
    hat.position.y = 1.74;
    g.add(hat);
  }
  g.userData.worker = { compliant };
  return g;
}

/** Diesel mobile lighting tower (night-shift detail). */
export function buildLightTower(x: number, z: number, rotY = 0) {
  const m = materials();
  const g = new THREE.Group();
  g.rotation.y = rotY;
  g.add(box(3.2, 1.2, 1.6, m.yellow, 0, 1.0, 0));
  for (const sx of [-1.2, 1.2]) {
    const w = mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 10), m.rubber);
    w.rotation.x = Math.PI / 2;
    w.position.set(sx, 0.35, 0.85);
    g.add(w);
    const w2 = w.clone();
    w2.position.z = -0.85;
    g.add(w2);
  }
  g.add(cyl(0.08, 0.1, 8, m.galv, 6, 0, 5.6, 0));
  const lamps = new THREE.Group();
  lamps.position.y = 9.6;
  lamps.add(box(1.8, 0.1, 0.1, m.galv));
  for (const lx of [-0.7, 0.7]) {
    for (const ly of [0.25, -0.25]) {
      lamps.add(box(0.5, 0.4, 0.2, m.steelDark, lx, ly, 0));
      lamps.add(box(0.4, 0.3, 0.05, m.lampOn, lx, ly, 0.12));
    }
  }
  g.add(lamps);
  snapToGround(g, x, z, 1.6, 0.9);
  return g;
}

/** Small site office / control room container on a plinth. */
export function buildContainerHut(w: number, d: number, mat: THREE.Material) {
  const m = materials();
  const g = new THREE.Group();
  g.add(box(w + 0.6, 0.8, d + 0.6, m.concrete, 0, -0.2, 0));
  g.add(box(w, 2.7, d, mat, 0, 1.55, 0));
  g.add(box(w + 0.3, 0.15, d + 0.3, m.steelDark, 0, 2.98, 0));
  g.add(box(w * 0.4, 0.9, 0.05, m.glass, 0, 1.9, d / 2 + 0.03));
  g.add(box(0.9, 2.0, 0.05, m.steelDark, w * 0.33, 1.2, d / 2 + 0.03));
  g.add(box(0.8, 0.5, 0.6, m.galv, -w * 0.3, 3.3, 0)); // AC unit
  return g;
}

/** Hand-railed steel stair between two heights (local frame). */
export function buildStair(height: number, run: number, width = 1.1) {
  const m = materials();
  const g = new THREE.Group();
  const steps = Math.max(3, Math.round(height / 0.25));
  for (let i = 0; i < steps; i++) {
    g.add(box(run / steps + 0.05, 0.05, width, m.galv, (i * run) / steps, (i * height) / steps, 0));
  }
  for (const z of [-width / 2, width / 2]) {
    g.add(strut(new THREE.Vector3(0, 1, z), new THREE.Vector3(run, height + 1, z), 0.03, m.orange, 4));
    g.add(strut(new THREE.Vector3(0, 0, z), new THREE.Vector3(run, height, z), 0.05, m.steel, 4));
  }
  return g;
}
