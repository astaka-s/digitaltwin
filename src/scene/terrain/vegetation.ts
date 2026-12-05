import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distToRoad, groundAt, heightAt, padD, PADS, pitInset, SEA_Y, vnoise } from './heightfield';
import { vegAt } from './siteData';
import { COAL_ROAD_CENTER, LAYOUT, ROAD_CENTER, CHECKPOINTS } from '../../data/siteLayout';
import { terrainNoiseTexture } from './terrainShader';

/**
 * East-Kalimantan secondary rainforest around the operation: tall emergent
 * trees with multi-lobed crowns, mid-storey trees, oil palms along the access
 * corridor and shrubs at clearing edges. All instanced; trunks sunk into the
 * ground so nothing floats on slopes. Crowns sway gently and get leaf-clump
 * shading from the shared noise texture.
 */

function hash(x: number, z: number) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Lumpy blob: icosphere with low-frequency radial noise and a bottom-dark gradient (fake AO). */
function lump(r: number, seed: number, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = vnoise(v.x * 1.7 + seed, v.z * 1.7 + v.y * 0.9 + seed * 2.1);
    v.multiplyScalar(0.82 + n * 0.36);
    v.y *= 0.78; // flatter than a sphere
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Weld the polyhedron so normals are smooth (foliage mass, not facets).
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const w = mergeVertices(g, 1e-4);
  w.computeVertexNormals();
  return w;
}

function shade(g: THREE.BufferGeometry, yMin: number, yMax: number, dark = 0.45) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.clamp((p.getY(i) - yMin) / (yMax - yMin), 0, 1);
    const k = dark + (1 - dark) * t ** 0.8;
    c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** Emergent rainforest tree crown (unit height ≈ 1 at top), several lobes. */
function crownGeometry(seed: number, lobes: number, spread: number, detail = 1) {
  const parts: THREE.BufferGeometry[] = [];
  const rnd = (k: number) => hash(seed * 7.1 + k, seed * 3.3 - k);
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rnd(i) * 1.2;
    const rr = i === 0 ? 0 : spread * (0.45 + rnd(i + 10) * 0.4);
    const r = (i === 0 ? 0.55 : 0.38 + rnd(i + 20) * 0.18) * (1 + spread * 0.2);
    const g = lump(r, seed * 10 + i, detail);
    g.translate(Math.cos(a) * rr, 0.72 + (i === 0 ? 0.12 : rnd(i + 30) * 0.12 - 0.04), Math.sin(a) * rr);
    parts.push(g);
  }
  const merged = mergeGeometries(parts)!;
  return shade(merged, 0.35, 1.05);
}

function trunkGeometry(branches: boolean) {
  const t = new THREE.CylinderGeometry(0.035, 0.06, 1, 6, 1);
  t.translate(0, 0.5, 0);
  t.deleteAttribute('uv');
  const parts: THREE.BufferGeometry[] = [t];
  if (branches) {
    for (let i = 0; i < 3; i++) {
      const b = new THREE.CylinderGeometry(0.012, 0.022, 0.32, 5);
      b.deleteAttribute('uv');
      b.translate(0, 0.16, 0);
      b.rotateZ(0.75);
      b.rotateY((i / 3) * Math.PI * 2 + 0.4);
      b.translate(0, 0.62 + i * 0.05, 0);
      parts.push(b);
    }
  }
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

/** Oil palm: short thick trunk + ring of arching fronds (double-sided strips). */
function palmFronds() {
  const parts: THREE.BufferGeometry[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const segs = 6;
    const len = 0.62 + hash(i, 3) * 0.12;
    const w = 0.09;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const x = t * len;
      const y = 0.95 + Math.sin(t * Math.PI * 0.55) * 0.2 - t * t * 0.42; // arch then droop
      const ww = w * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.05));
      pos.push(x, y, -ww, x, y - 0.015, ww);
      if (s < segs) {
        const k = s * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.rotateZ(-0.05 + hash(i, 9) * 0.15);
    g.rotateY((i / n) * Math.PI * 2 + hash(i, 1) * 0.3);
    parts.push(g);
  }
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return shade(g, 0.55, 1.15, 0.55);
}

function foliageMaterial(uniforms: { uTime: { value: number }; uNoise: { value: THREE.Texture } }, side: THREE.Side = THREE.FrontSide) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vLeafP;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 iPos = vec3(0.0);
        #endif
        float sway = sin(uTime * 1.3 + iPos.x * 0.05 + iPos.z * 0.07) * 0.025 + sin(uTime * 2.7 + iPos.z * 0.11) * 0.01;
        transformed.x += sway * max(transformed.y - 0.3, 0.0);
        transformed.z += sway * 0.6 * max(transformed.y - 0.3, 0.0);
        vLeafP = transformed * 3.0 + iPos * 0.37;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uNoise;\nvarying vec3 vLeafP;').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
        {
          // Leaf clumps: two noise scales break up the smooth blob into foliage masses.
          float a = texture2D(uNoise, vLeafP.xz * 0.06 + vLeafP.y * 0.04).r;
          float b = texture2D(uNoise, vLeafP.xy * 0.17 + 0.3).g;
          float clump = a * 0.6 + b * 0.4;
          diffuseColor.rgb *= 0.5 + 0.95 * clump * clump * 1.4;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.15, 1.1, 0.7), smoothstep(0.62, 0.8, b) * 0.5);
        }`,
    );
  };
  m.customProgramCacheKey = () => `foliage-${side}`;
  return m;
}

export interface Vegetation {
  group: THREE.Group;
  uniforms: { uTime: { value: number }; uNoise: { value: THREE.Texture } };
  /** Re-bucket crowns into near (detailed) / far (low-poly) LODs for a camera position in site space. */
  updateLod: (camX: number, camZ: number) => void;
  /** Detail tier: LOD distance and whether trees cast shadows. */
  setDetail: (lodNear: number, shadows: boolean) => void;
}

/** `keepClear`: viewpoints (e.g. camera presets) to keep free of tall trees in the foreground. */
export function buildVegetation(keepClear: { x: number; z: number; r: number }[] = []): Vegetation {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const uniforms = { uTime: { value: 0 }, uNoise: { value: terrainNoiseTexture() as THREE.Texture } };
  const leafMat = foliageMaterial(uniforms);
  const frondMat = foliageMaterial(uniforms, THREE.DoubleSide);
  const barkMat = new THREE.MeshStandardMaterial({ color: '#5a4a3a', roughness: 0.95 });
  const palmBarkMat = new THREE.MeshStandardMaterial({ color: '#4d4232', roughness: 0.95 });

  const VARIANTS: [number, number, number][] = [
    [1, 5, 0.75],
    [2, 6, 0.95],
    [3, 4, 0.6],
    [4, 3, 0.45],
  ];
  const crowns = VARIANTS.map(([a, b, c]) => crownGeometry(a, b, c, 1));
  const crownsLo = VARIANTS.map(([a, b, c]) => crownGeometry(a, b, c, 0));
  const trunkTall = trunkGeometry(true);
  const shrubGeo = shade(lump(0.5, 77, 1).translate(0, 0.32, 0), 0, 0.7, 0.5);
  // Far ring: two low-poly lobes, no trunks or shadows (seen only from a distance).
  const farCrown = crownGeometry(5, 2, 0.4, 0);
  const far: Inst[] = [];
  const frondGeo = palmFronds();
  const palmTrunk = new THREE.CylinderGeometry(0.06, 0.08, 1, 7).translate(0, 0.5, 0);

  // 3D vegetation where the eye goes: bands around the pit, plant, checkpoints,
  // stockpiles and port, and along both roads. Everywhere else the satellite
  // imagery carries the canopy. Trees only grow where the imagery shows
  // vegetation; palms stand on the plantation's 9 m grid.
  const discs = [
    { x: 0, z: 0, r: 2400 }, // pit and its surrounds
    { x: LAYOUT.plantOrigin.x + 100, z: LAYOUT.plantOrigin.z, r: 650 },
    ...CHECKPOINTS.map((c) => ({ x: c.pos.x, z: c.pos.z, r: 380 })),
    { x: LAYOUT.northStockpile.x, z: LAYOUT.northStockpile.z, r: 420 },
    { x: LAYOUT.portStockA.x + 60, z: LAYOUT.portStockA.z, r: 650 },
  ];
  const roads = [ROAD_CENTER, COAL_ROAD_CENTER];
  const okSpot = (x: number, z: number, clearance: number) =>
    pitInset(x, z) < -45 &&
    !PADS.some((pd) => padD(pd, x, z) < 1.6) &&
    distToRoad(x, z) > clearance &&
    groundAt(x, z) > SEA_Y + 1.5 &&
    !keepClear.some((c) => Math.hypot(x - c.x, z - c.z) < c.r);
  /** Candidate point: half from the work-area discs, half from 160 m road bands. */
  const candidate = (g: number): [number, number] => {
    if (hash(g, 0.37) < 0.5) {
      const d = discs[Math.floor(hash(g, 1.1) * discs.length)];
      const a = hash(g, 2.3) * Math.PI * 2;
      const r = Math.sqrt(hash(3.7, g)) * d.r;
      return [d.x + Math.cos(a) * r, d.z + Math.sin(a) * r];
    }
    const road = roads[hash(g, 4.9) < 0.25 ? 0 : 1];
    const i = Math.floor(hash(g, 5.3) * (road.length - 1));
    const a = road[i];
    const b = road[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const side = (hash(g, 6.1) < 0.5 ? -1 : 1) * (18 + hash(7.7, g) * 150);
    return [a.x + ((b.z - a.z) / len) * side, a.z - ((b.x - a.x) / len) * side];
  };
  const plantation = (x: number, z: number) => vnoise(x * 0.0016 + 3.1, z * 0.0016) > 0.42;

  // Instance buckets.
  type Inst = { x: number; z: number; y: number; h: number; w: number; rot: number; hue: number };
  const trees: Inst[][] = crowns.map(() => []);
  const shrubs: Inst[] = [];
  const palms: Inst[] = [];
  const palmCells = new Set<number>();

  const TREE_COUNT = 6000;
  const PALM_COUNT = 9000;
  let placed = 0;
  for (let g = 0; (placed < TREE_COUNT || palms.length < PALM_COUNT) && g < 400000; g++) {
    let [x, z] = candidate(g);
    const veg = vegAt(x, z);
    if (hash(g, 5.5) > veg * 1.15) continue;
    if (plantation(x, z)) {
      if (palms.length >= PALM_COUNT) continue;
      // Snap to the plantation grid (9 m triangular spacing, rows north–south).
      const col = Math.round(x / 9);
      const row = Math.round(z / 7.8);
      x = col * 9 + (row % 2) * 4.5;
      z = row * 7.8;
      const key = col * 100003 + row;
      if (palmCells.has(key) || !okSpot(x, z, 22)) continue;
      palmCells.add(key);
      palms.push({ x, z, y: heightAt(x, z), h: 9 + hash(z, x) * 4, w: 7 + hash(x, z * 3) * 2, rot: hash(x, z) * 6.28, hue: hash(x * 5, z) });
      continue;
    }
    if (placed >= TREE_COUNT || !okSpot(x, z, 26)) continue;
    const y = heightAt(x, z);
    const emergent = hash(x, z * 1.3) > 0.86;
    const h = emergent ? 22 + hash(z, x) * 12 : 11 + hash(z, x) * 9;
    const w = h * (emergent ? 0.55 : 0.5) * (0.8 + hash(x * 3, z) * 0.4);
    const v = Math.floor(hash(x * 1.7, z * 2.9) * crowns.length);
    trees[v].push({ x, z, y, h, w, rot: hash(x * 2, z) * Math.PI * 2, hue: hash(x, 3) });
    placed++;
  }

  // Shrubs and saplings along clearing edges (regrowth at road shoulders and pads).
  for (let g = 0; shrubs.length < 1800 && g < 120000; g++) {
    const [x, z] = candidate(g + 7919);
    if (!okSpot(x, z, 14)) continue;
    const dr = distToRoad(x, z);
    if (dr > 40 && hash(g, 4.4) > 0.2) continue;
    const s = 1.4 + hash(x, z) * 2.6;
    shrubs.push({ x, z, y: heightAt(x, z), h: s, w: s * (1.1 + hash(z, x) * 0.6), rot: hash(x, z * 2) * 6.28, hue: hash(z, 7) });
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const color = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);

  const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: Inst[], fn: (it: Inst, i: number) => void, shadow = true) => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    list.forEach((it, i) => {
      fn(it, i);
      im.setMatrixAt(i, m);
    });
    im.count = list.length;
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.userData.noXray = true;
    im.frustumCulled = false;
    im.computeBoundingSphere();
    group.add(im);
    return im;
  };

  // Crowns: a detailed and a low-poly InstancedMesh per variant. Every instance
  // has a precomputed matrix + colour; updateLod() copies each into whichever
  // LOD its distance to the camera calls for.
  interface LodSet {
    list: Inst[];
    mats: Float32Array;
    cols: Float32Array;
    hi: THREE.InstancedMesh;
    lo: THREE.InstancedMesh;
  }
  const lodSets: LodSet[] = [];
  crowns.forEach((geo, vi) => {
    const list = trees[vi];
    const mats = new Float32Array(list.length * 16);
    const cols = new Float32Array(list.length * 3);
    list.forEach((it, i) => {
      q.setFromAxisAngle(up, it.rot);
      p.set(it.x, it.y - 0.3, it.z);
      s.set(it.w, it.h, it.w);
      m.compose(p, q, s).toArray(mats, i * 16);
      color.setHSL(0.24 + it.hue * 0.09, 0.28 + hash(it.z, it.x) * 0.18, 0.13 + hash(it.x, it.z * 3) * 0.07).toArray(cols, i * 3);
    });
    const mk = (g: THREE.BufferGeometry) => {
      const im = new THREE.InstancedMesh(g, leafMat, Math.max(1, list.length));
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, list.length) * 3), 3);
      im.castShadow = true;
      im.receiveShadow = true;
      im.userData.noXray = true;
      im.frustumCulled = false;
      im.count = 0;
      group.add(im);
      return im;
    };
    lodSets.push({ list, mats, cols, hi: mk(geo), lo: mk(crownsLo[vi]) });
    makeInst(trunkTall, barkMat, list, (it) => {
      q.setFromAxisAngle(up, it.rot);
      p.set(it.x, it.y - 0.5, it.z);
      s.set(it.h * 0.55, it.h, it.h * 0.55);
      m.compose(p, q, s);
    });
  });
  let lodNear = 230;
  const setDetail = (near: number, shadows: boolean) => {
    lodNear = near;
    group.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh && !neverShadow.has(o)) o.castShadow = shadows;
    });
  };
  // Far-ring canopy and shrubs never cast shadows (outside the shadow frustum / too small).
  const neverShadow = new Set<THREE.Object3D>();
  const updateLod = (cx: number, cz: number) => {
    const near2 = lodNear * lodNear;
    for (const set of lodSets) {
      let nh = 0;
      let nl = 0;
      const hm = set.hi.instanceMatrix.array as Float32Array;
      const lm = set.lo.instanceMatrix.array as Float32Array;
      const hc = set.hi.instanceColor!.array as Float32Array;
      const lc = set.lo.instanceColor!.array as Float32Array;
      for (let i = 0; i < set.list.length; i++) {
        const it = set.list[i];
        const d2 = (it.x - cx) ** 2 + (it.z - cz) ** 2;
        if (d2 < near2) {
          hm.set(set.mats.subarray(i * 16, i * 16 + 16), nh * 16);
          hc.set(set.cols.subarray(i * 3, i * 3 + 3), nh * 3);
          nh++;
        } else {
          lm.set(set.mats.subarray(i * 16, i * 16 + 16), nl * 16);
          lc.set(set.cols.subarray(i * 3, i * 3 + 3), nl * 3);
          nl++;
        }
      }
      set.hi.count = nh;
      set.lo.count = nl;
      for (const im of [set.hi, set.lo]) {
        im.instanceMatrix.needsUpdate = true;
        im.instanceColor!.needsUpdate = true;
      }
    }
  };
  updateLod(0, 1e6);

  const farMesh = makeInst(
    farCrown,
    leafMat,
    far,
    (it) => {
      q.setFromAxisAngle(up, it.rot);
      p.set(it.x, it.y - 0.3, it.z);
      s.set(it.w, it.h, it.w);
      m.compose(p, q, s);
    },
    false,
  );
  far.forEach((it, i) => farMesh.setColorAt(i, color.setHSL(0.24 + it.hue * 0.09, 0.28 + hash(it.z, it.x) * 0.18, 0.13 + hash(it.x, it.z * 3) * 0.07)));

  const shrub = makeInst(
    shrubGeo,
    leafMat,
    shrubs,
    (it) => {
      q.setFromAxisAngle(up, it.rot);
      p.set(it.x, it.y - 0.25, it.z);
      s.set(it.w, it.h, it.w);
      m.compose(p, q, s);
    },
    false,
  );
  shrubs.forEach((it, i) => shrub.setColorAt(i, color.setHSL(0.22 + it.hue * 0.08, 0.3, 0.14 + it.hue * 0.06)));

  const fronds = makeInst(frondGeo, frondMat, palms, (it) => {
    q.setFromAxisAngle(up, it.rot);
    p.set(it.x, it.y + it.h * 0.02, it.z);
    s.set(it.w, it.h, it.w);
    m.compose(p, q, s);
  });
  palms.forEach((it, i) => fronds.setColorAt(i, color.setHSL(0.21 + it.hue * 0.05, 0.4, 0.17)));
  makeInst(palmTrunk, palmBarkMat, palms, (it) => {
    p.set(it.x, it.y - 0.4, it.z);
    s.set(it.h * 0.55, it.h * 0.98, it.h * 0.55);
    m.compose(p, q.identity(), s);
  });

  neverShadow.add(shrub).add(farMesh);
  return { group, uniforms, updateLod, setDetail };
}
