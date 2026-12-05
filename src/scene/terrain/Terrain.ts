import * as THREE from 'three';
import { patchTerrainMaterial } from './terrainShader';
import { groundAt, heightAt, padD, PADS, PIT, pitInset, roadQuery, SEA_Y, smoothstep, SUMP, TERRAIN_BOUNDS } from './heightfield';
import { site } from './siteData';

const C = (hex: string) => new THREE.Color(hex);
const PAL = {
  forest: C('#2c4223'),
  cleared: C('#8a6a48'),
  overburden: C('#9a6b45'),
  sandstone: C('#a89070'),
  claystone: C('#7e6a5b'),
  coal: C('#17171a'),
  benchTop: C('#a3876a'),
  road: C('#8b5e3c'),
  pad: C('#77736b'),
  mud: C('#4e4031'),
  seabed: C('#5a5440'),
};

function strataColor(depth: number, out: THREE.Color) {
  // depth in metres below the pit crest (positive)
  const seams = [
    [24, 27.5],
    [52, 57],
    [96, 112],
  ];
  for (const [a, b] of seams) if (depth > a && depth < b) return out.copy(PAL.coal);
  const band = Math.sin(depth * 0.9) * 0.5 + 0.5;
  if (depth < 10) return out.copy(PAL.overburden).lerp(PAL.cleared, band * 0.4);
  if (depth < 45) return out.copy(PAL.sandstone).lerp(PAL.claystone, band * 0.6);
  return out.copy(PAL.claystone).lerp(PAL.sandstone, band * 0.35);
}

function hash(x: number, z: number) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

const CHUNK = 400;

/** Grid spacing for one tile: fine where the pit benches are, coarse over plantation and sea. */
function tileStep(x0: number, z0: number) {
  let pit = false;
  let pitEdge = false;
  let busy = false;
  let land = false;
  for (let i = 0; i <= 8; i++)
    for (let j = 0; j <= 8; j++) {
      const x = x0 + (i / 8) * CHUNK;
      const z = z0 + (j / 8) * CHUNK;
      const d = pitInset(x, z);
      if (d > -70) pit = true;
      if (d > -70 && d < PIT.deepInset + 30) pitEdge = true;
      if (roadQuery(x, z).d < 70 || PADS.some((p) => padD(p, x, z) < 1.8)) busy = true;
      if (groundAt(x, z) > SEA_Y - 0.5) land = true;
    }
  if (pitEdge) return 5;
  if (pit) return 10;
  if (busy) return 8;
  return land ? 25 : 50;
}

export function buildTerrain() {
  const { minX, maxX, minZ, maxZ } = TERRAIN_BOUNDS;
  const pos: number[] = [];
  const nrm: number[] = [];
  const colors: number[] = [];
  const mask: number[] = [];
  const roadD: number[] = [];
  const index: number[] = [];
  const col = new THREE.Color();
  const tmp = new THREE.Color();

  const pushVertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    const slope = 1 - ny;
    const noise = hash(Math.floor(x / 3), Math.floor(z / 3));
    const cut = groundAt(x, z) - y;
    const d = pitInset(x, z);
    const pitW = d > -45 ? smoothstep(0.6, 2.5, cut) : 0;
    const r = roadQuery(x, z);

    // Pit: strata on faces, dusty bench tops, coal floor, sump mud.
    if (pitW > 0) {
      const depth = PIT.crestY - y;
      if (slope > 0.06) strataColor(depth, col);
      else col.copy(PAL.benchTop).lerp(PAL.claystone, Math.min(1, depth / (PIT.crestY - PIT.deepY)) * 0.6);
      if (y < PIT.deepY + 1.5) col.copy(PAL.coal).lerp(PAL.claystone, 0.25 + noise * 0.15);
      const sd = Math.hypot(x - SUMP.x, z - SUMP.z) / SUMP.r;
      if (sd < 1.4) col.lerp(PAL.mud, smoothstep(1.4, 0.8, sd));
      col.lerp(PAL.cleared, 1 - pitW);
    } else col.copy(PAL.cleared);

    // Pads: compacted gravel with a cleared ring.
    let padW = 0;
    let ring = 0;
    for (const p of PADS) {
      const pd = padD(p, x, z);
      padW = Math.max(padW, smoothstep(1.12, 0.96, pd));
      ring = Math.max(ring, smoothstep(1.45, 1.1, pd));
    }
    col.lerp(PAL.pad, padW * (1 - pitW));

    // Roads: running surface under the road mesh, cleared shoulders.
    const roadT = smoothstep(r.half + 2, r.half - 1, r.d);
    const shoulder = smoothstep(r.half + 12, r.half + 3, r.d);
    tmp.copy(PAL.road).lerp(PAL.cleared, noise * 0.2);
    col.lerp(tmp, roadT);

    const sea = smoothstep(SEA_Y - 0.2, SEA_Y - 1.2, y);
    col.lerp(PAL.seabed, sea);

    const v = 0.9 + noise * 0.2;
    colors.push(col.r * v, col.g * v, col.b * v);
    const proc = Math.max(pitW, padW, roadT, sea);
    // Imagery weight: natural ground; cleared rings/shoulders keep a faded image.
    const nat = (1 - proc) * (1 - 0.55 * Math.max(ring * (1 - padW), shoulder * (1 - roadT)));
    mask.push(roadT, pitW, padW, nat);
    roadD.push(Math.min(r.d, 40));
    pos.push(x, y, z);
    nrm.push(nx, ny, nz);
  };

  let tiles = 0;
  for (let z0 = minZ; z0 < maxZ - 1; z0 += CHUNK) {
    for (let x0 = minX; x0 < maxX - 1; x0 += CHUNK) {
      const w = Math.min(CHUNK, maxX - x0);
      const dpt = Math.min(CHUNK, maxZ - z0);
      const step = tileStep(x0, z0);
      const nx = Math.max(1, Math.round(w / step));
      const nz = Math.max(1, Math.round(dpt / step));
      const sx = w / nx;
      const sz = dpt / nz;
      // Heights with a one-cell border so normals match across tile seams.
      const H = new Float32Array((nx + 3) * (nz + 3));
      for (let j = -1; j <= nz + 1; j++) for (let i = -1; i <= nx + 1; i++) H[(j + 1) * (nx + 3) + (i + 1)] = heightAt(x0 + i * sx, z0 + j * sz);
      const h = (i: number, j: number) => H[(j + 1) * (nx + 3) + (i + 1)];
      const base = pos.length / 3;
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const ddx = (h(i + 1, j) - h(i - 1, j)) / (2 * sx);
          const ddz = (h(i, j + 1) - h(i, j - 1)) / (2 * sz);
          const l = Math.hypot(ddx, 1, ddz);
          pushVertex(x0 + i * sx, h(i, j), z0 + j * sz, -ddx / l, 1 / l, -ddz / l);
        }
      }
      const row = nx + 1;
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          const a = base + j * row + i;
          index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
        }
      // Skirts: hang each tile edge down so resolution changes never open cracks.
      const drop = 2.5 + step * 0.3;
      const edges: number[][] = [
        Array.from({ length: row }, (_, i) => base + i), // north
        Array.from({ length: row }, (_, i) => base + nz * row + (nx - i)), // south (reversed)
        Array.from({ length: nz + 1 }, (_, j) => base + (nz - j) * row), // west (reversed)
        Array.from({ length: nz + 1 }, (_, j) => base + j * row + nx), // east
      ];
      for (const e of edges) {
        const sb = pos.length / 3;
        for (const vi of e) {
          pos.push(pos[vi * 3], pos[vi * 3 + 1] - drop, pos[vi * 3 + 2]);
          nrm.push(nrm[vi * 3], nrm[vi * 3 + 1], nrm[vi * 3 + 2]);
          colors.push(colors[vi * 3], colors[vi * 3 + 1], colors[vi * 3 + 2]);
          mask.push(mask[vi * 4], mask[vi * 4 + 1], mask[vi * 4 + 2], mask[vi * 4 + 3]);
          roadD.push(roadD[vi]);
        }
        for (let k = 0; k < e.length - 1; k++) {
          // Both windings: the gap a skirt covers can be seen from either side.
          index.push(e[k], e[k + 1], sb + k, e[k + 1], sb + k + 1, sb + k);
          index.push(e[k], sb + k, e[k + 1], e[k + 1], sb + k, sb + k + 1);
        }
      }
      tiles++;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aMask', new THREE.Float32BufferAttribute(mask, 4));
  geo.setAttribute('aRoadD', new THREE.Float32BufferAttribute(roadD, 1));
  geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();

  const s = site();
  const imagery = new THREE.Texture(s.imagery);
  imagery.colorSpace = THREE.SRGBColorSpace;
  imagery.flipY = false;
  imagery.anisotropy = 8;
  imagery.generateMipmaps = true;
  imagery.minFilter = THREE.LinearMipmapLinearFilter;
  imagery.wrapS = imagery.wrapT = THREE.ClampToEdgeWrapping;
  imagery.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const uniforms = patchTerrainMaterial(mat, imagery, s.bounds);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  mesh.userData.isTerrain = true;
  mesh.userData.uniforms = uniforms;
  mesh.userData.stats = { tiles, vertices: pos.length / 3, triangles: index.length / 3 };
  return mesh;
}
