import * as THREE from 'three';
import { patchTerrainMaterial } from './terrainShader';
import {
  heightAt,
  pitD,
  distToRoad,
  rampWeight,
  PADS,
  PIT,
  PIT_DEPTH,
  RIVER,
  SUMP,
  TERRAIN_BOUNDS,
  smoothstep,
} from './heightfield';

const C = (hex: string) => new THREE.Color(hex);
const PAL = {
  forest: C('#2c4223'),
  forest2: C('#3d5a2c'),
  grass: C('#5d6e38'),
  cleared: C('#8a6a48'),
  overburden: C('#9a6b45'),
  sandstone: C('#a89070'),
  claystone: C('#7e6a5b'),
  coal: C('#17171a'),
  benchTop: C('#a3876a'),
  road: C('#8b5e3c'),
  roadWorn: C('#a07454'),
  pad: C('#77736b'),
  mud: C('#4e4031'),
  riverBed: C('#3b3226'),
};

function strataColor(depth: number, out: THREE.Color) {
  // depth in metres below crest (positive)
  const seams = [
    [13.5, 16.5],
    [29, 33],
    [44, 49],
  ];
  for (const [a, b] of seams) if (depth > a && depth < b) return out.copy(PAL.coal);
  const band = Math.sin(depth * 0.9) * 0.5 + 0.5;
  if (depth < 8) return out.copy(PAL.overburden).lerp(PAL.cleared, band * 0.4);
  if (depth < 26) return out.copy(PAL.sandstone).lerp(PAL.claystone, band * 0.6);
  return out.copy(PAL.claystone).lerp(PAL.sandstone, band * 0.35);
}

function hash(x: number, z: number) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

export function buildTerrain() {
  const { minX, maxX, minZ, maxZ } = TERRAIN_BOUNDS;
  const step = 1.6;
  const nx = Math.round((maxX - minX) / step);
  const nz = Math.round((maxZ - minZ) / step);
  const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, nx, nz);
  geo.rotateX(-Math.PI / 2);
  geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  // Pass 1: heights, then normals from the mesh itself (cheaper than sampling the field).
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal as THREE.BufferAttribute;

  const colors = new Float32Array(pos.count * 3);
  const mask = new Float32Array(pos.count * 4);
  const roadD = new Float32Array(pos.count);
  const col = new THREE.Color();
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    const slope = 1 - nrm.getY(i);
    const d = pitD(x, z);
    const noise = hash(Math.floor(x / 3), Math.floor(z / 3));
    const dr = distToRoad(x, z);
    let padW = 0;

    if (d < 1.0) {
      // Pit: strata on faces, dusty bench tops, haul ramp.
      const depth = -y;
      if (slope > 0.06) strataColor(depth, col);
      else col.copy(PAL.benchTop).lerp(PAL.claystone, (depth / PIT_DEPTH) * 0.6);
      if (depth > PIT_DEPTH - 1) col.copy(PAL.coal).lerp(PAL.claystone, 0.25 + noise * 0.15);
      const rw = rampWeight(x, z);
      if (rw > 0.5) col.lerp(PAL.road, rw * 0.85);
      const sd = Math.hypot(x - SUMP.x, z - SUMP.z) / SUMP.r;
      if (sd < 1.15) col.lerp(PAL.mud, smoothstep(1.15, 0.7, sd));
    } else {
      // Natural ground: forest floor -> cleared buffer near pit/pads/road.
      col.copy(PAL.forest).lerp(PAL.forest2, noise * 0.7);
      if (noise > 0.82) col.lerp(PAL.grass, 0.5);
      const pitBuffer = smoothstep(1.28, 1.02, d);
      col.lerp(PAL.cleared, pitBuffer);
      for (const p of PADS) {
        const pd = Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz);
        const w = smoothstep(1.12, 0.96, pd);
        padW = Math.max(padW, w);
        col.lerp(PAL.pad, w);
        col.lerp(PAL.cleared, smoothstep(1.35, 1.12, pd) * 0.65 * (pd > 1.12 ? 1 : 0));
      }
    }
    // Haul road (on top of everything except river).
    let roadT = 0;
    if (dr < 13) {
      roadT = smoothstep(11, 8.5, dr);
      tmp.copy(PAL.road).lerp(PAL.roadWorn, Math.abs(Math.sin(dr * 0.9)) * 0.4 + noise * 0.15);
      col.lerp(tmp, roadT);
      col.lerp(PAL.cleared, smoothstep(13, 10.5, dr) * (1 - roadT) * 0.8);
    }
    const ramp = d < 1 ? rampWeight(x, z) : 0;
    // River banks / bed.
    const bank = smoothstep(RIVER.x0 - 34, RIVER.x0 + 6, x);
    col.lerp(PAL.mud, bank);
    if (y < RIVER.waterY - 1) col.lerp(PAL.riverBed, 0.8);

    const v = 0.9 + noise * 0.2;
    colors[i * 3] = col.r * v;
    colors[i * 3 + 1] = col.g * v;
    colors[i * 3 + 2] = col.b * v;

    const pitW = smoothstep(1.02, 0.98, d);
    const cleared = Math.max(smoothstep(1.28, 1.02, d), smoothstep(16, 11, dr));
    mask[i * 4] = Math.max(roadT, ramp);
    mask[i * 4 + 1] = pitW * (1 - ramp);
    mask[i * 4 + 2] = padW;
    mask[i * 4 + 3] = (1 - pitW) * (1 - padW) * (1 - roadT) * (1 - bank) * (1 - cleared * 0.7);
    // Ruts follow the in-pit ramp too: measure across the ramp there.
    roadD[i] = ramp > 0.5 ? Math.abs(z - PIT.cz) : Math.min(dr, 40);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aMask', new THREE.BufferAttribute(mask, 4));
  geo.setAttribute('aRoadD', new THREE.BufferAttribute(roadD, 1));

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const uniforms = patchTerrainMaterial(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  mesh.userData.isTerrain = true;
  mesh.userData.uniforms = uniforms;
  return mesh;
}

export const PIT_RIM_Y = 0;
export { PIT };
