import * as THREE from 'three';
import { materials } from './materials';
import { box, mesh, strut, tagPickable } from './builders';
import { heightAt } from '../terrain/heightfield';

/**
 * Inclined troughed belt conveyor between two world points: enclosed truss
 * gallery, belt, walkway, trestle supports snapped onto the terrain, and an
 * instanced stream of coal lumps that moves at the live belt speed.
 */
export interface Conveyor {
  id: string;
  group: THREE.Group;
  /** Belt speed in m/s (0 = stopped). */
  speed: number;
  update(dt: number): void;
  start: THREE.Vector3;
  end: THREE.Vector3;
}

const UP = new THREE.Vector3(0, 1, 0);

export function buildConveyor(
  id: string,
  start: THREE.Vector3,
  end: THREE.Vector3,
  opts: { width?: number; supportSpacing?: number; particles?: number } = {},
): Conveyor {
  const m = materials();
  const width = opts.width ?? 2.4;
  const spacing = opts.supportSpacing ?? 14;
  const group = new THREE.Group();
  group.name = id;

  const dir = end.clone().sub(start);
  const len = dir.length();
  dir.normalize();
  const horiz = new THREE.Vector3(dir.x, 0, dir.z).normalize();
  const yaw = Math.atan2(-horiz.z, horiz.x);
  const pitch = Math.asin(dir.y);

  // Gallery: local frame with +x along the belt.
  const gallery = new THREE.Group();
  gallery.position.copy(start);
  gallery.rotation.set(0, yaw, pitch, 'YZX');
  group.add(gallery);

  const trussH = 1.6;
  const half = width / 2;
  // Stringers (top + bottom chords)
  for (const z of [-half - 0.2, half + 0.2]) {
    gallery.add(box(len, 0.18, 0.18, m.steel, len / 2, 0, z));
    gallery.add(box(len, 0.18, 0.18, m.steel, len / 2, -trussH, z));
  }
  // Diagonal web members
  const nPanels = Math.max(2, Math.round(len / 3.2));
  const pl = len / nPanels;
  const web = new THREE.Group();
  for (let i = 0; i < nPanels; i++) {
    for (const z of [-half - 0.2, half + 0.2]) {
      const a = new THREE.Vector3(i * pl, 0, z);
      const b = new THREE.Vector3((i + 1) * pl, -trussH, z);
      if (i % 2) [a.y, b.y] = [-trussH, 0];
      web.add(strut(a, b, 0.06, m.steel, 4));
      web.add(strut(new THREE.Vector3(i * pl, 0, z), new THREE.Vector3(i * pl, -trussH, z), 0.06, m.steel, 4));
    }
  }
  gallery.add(web);
  // Belt (carrying strand, troughed look) + return strand + walkway
  const belt = box(len, 0.12, width * 0.82, m.belt, len / 2, 0.22, 0);
  gallery.add(belt);
  gallery.add(box(len, 0.06, width * 0.8, m.belt, len / 2, -0.7, 0));
  const walk = box(len, 0.08, 0.9, m.galv, len / 2, -0.1, half + 0.85);
  gallery.add(walk);
  gallery.add(box(len, 0.05, 0.05, m.orange, len / 2, 1.0, half + 1.28));
  // Head + tail pulleys
  for (const x of [0, len]) {
    const p = mesh(new THREE.CylinderGeometry(0.45, 0.45, width, 14), m.steelDark);
    p.rotation.x = Math.PI / 2;
    p.position.set(x, -0.1, 0);
    gallery.add(p);
  }
  // Drive house at head end
  gallery.add(box(2.2, 1.6, 2.4, m.yellowDirty, len - 0.6, -0.4, -half - 1.6));

  // Trestle supports — feet embedded into terrain, so nothing floats.
  const nSup = Math.max(1, Math.floor(len / spacing));
  for (let i = 1; i <= nSup; i++) {
    const t = i / (nSup + 1);
    const p = start.clone().lerp(end, t);
    const bottom = p.y - trussH - 0.1;
    for (const side of [-1, 1]) {
      const off = new THREE.Vector3(-horiz.z, 0, horiz.x).multiplyScalar(side * (half + 0.5));
      const fx = p.x + off.x;
      const fz = p.z + off.z;
      const gy = heightAt(fx, fz);
      if (bottom - gy < 0.6) continue;
      const leg = strut(new THREE.Vector3(fx, gy - 0.4, fz), new THREE.Vector3(fx, bottom, fz), 0.16, m.steel, 6);
      group.add(leg);
      const foot = box(1.0, 0.6, 1.0, m.concrete, fx, gy - 0.1, fz);
      foot.userData.grounded = { halfW: 0.5, halfD: 0.5, embed: true };
      group.add(foot);
    }
    const crossY = bottom;
    const a = new THREE.Vector3(p.x - horiz.z * (half + 0.5), crossY, p.z + horiz.x * (half + 0.5));
    const b = new THREE.Vector3(p.x + horiz.z * (half + 0.5), crossY, p.z - horiz.x * (half + 0.5));
    if (crossY - heightAt(p.x, p.z) > 0.6) group.add(strut(a, b, 0.1, m.steel, 4));
  }

  // Coal lump particles (instanced).
  const count = opts.particles ?? Math.min(260, Math.round(len * 2.2));
  const lumpGeo = new THREE.DodecahedronGeometry(0.28, 0);
  const lumps = new THREE.InstancedMesh(lumpGeo, m.coal, count);
  lumps.castShadow = false;
  const offsets = new Float32Array(count);
  const lateral = new Float32Array(count);
  const scales = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    offsets[i] = Math.random() * len;
    lateral[i] = (Math.random() - 0.5) * width * 0.55;
    scales[i] = 0.6 + Math.random() * 0.9;
  }
  gallery.add(lumps);
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sv = new THREE.Vector3();
  const pv = new THREE.Vector3();

  const conv: Conveyor = {
    id,
    group,
    speed: 4.2,
    start,
    end,
    update(dt: number) {
      const adv = conv.speed * dt;
      for (let i = 0; i < count; i++) {
        offsets[i] = (offsets[i] + adv) % len;
        pv.set(offsets[i], 0.48 + Math.abs(lateral[i]) * -0.25, lateral[i]);
        q.setFromAxisAngle(UP, i * 1.7);
        const sc = scales[i];
        sv.set(sc, sc * 0.8, sc);
        mtx.compose(pv, q, sv);
        lumps.setMatrixAt(i, mtx);
      }
      lumps.instanceMatrix.needsUpdate = true;
    },
  };
  conv.update(0);
  tagPickable(group, id, 'machine');
  return conv;
}
