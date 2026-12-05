import * as THREE from 'three';
import { heightAt } from '../terrain/heightfield';

/** Shared draped-road builder for haul roads: surface, end turnaround pads, safety windrows. */

let roadTex: THREE.CanvasTexture | null = null;
function roadTexture() {
  if (roadTex) return roadTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8f6243';
  g.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `rgba(${60 + Math.random() * 80},${40 + Math.random() * 50},${25 + Math.random() * 30},${Math.random() * 0.35})`;
    g.fillRect(Math.random() * 128, Math.random() * 512, 2, 2 + Math.random() * 6);
  }
  // Tyre ruts for both lanes
  for (const x of [22, 44, 84, 106]) {
    g.fillStyle = 'rgba(55,38,25,0.35)';
    g.fillRect(x - 5, 0, 10, 512);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  roadTex = t;
  return t;
}

export function buildRoadSurface(
  pts: THREE.Vector3[],
  width: number,
  opts: { name: string; berm: (x: number, z: number, i: number, n: number) => boolean; padRadius?: number },
) {
  const group = new THREE.Group();
  const half = width / 2;
  const n = pts.length;
  const verts: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  let v = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const d = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
    const across = 6;
    for (let k = 0; k <= across; k++) {
      const o = -half + (k / across) * width;
      const x = pts[i].x - d.y * o;
      const z = pts[i].z + d.x * o;
      verts.push(x, heightAt(x, z) + 0.12, z);
      uvs.push(k / across, v / 12);
    }
    if (i < n - 1) v += pts[i].distanceTo(pts[i + 1]);
  }
  const row = 7;
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < row - 1; k++) {
      const a = i * row + k;
      idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  // Turnaround pads at both ends (draped discs)
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTexture(),
    roughness: 0.96,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const road = new THREE.Mesh(geo, roadMat);
  road.receiveShadow = true;
  road.name = opts.name;
  road.userData.noPick = true;
  group.add(road);

  for (const end of [pts[0], pts[n - 1]]) {
    const disc = new THREE.CircleGeometry(opts.padRadius ?? 15, 32).rotateX(-Math.PI / 2);
    const dp = disc.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dp.count; i++) {
      const x = dp.getX(i) + end.x;
      const z = dp.getZ(i) + end.z;
      dp.setXYZ(i, x, heightAt(x, z) + 0.1, z);
    }
    disc.computeVertexNormals();
    const pad = new THREE.Mesh(disc, roadMat);
    pad.receiveShadow = true;
    pad.userData.noPick = true;
    group.add(pad);
  }

  // Safety windrows (berms) outside the pit, along both shoulders.
  const bermVerts: number[] = [];
  const bermIdx: number[] = [];
  for (const side of [-1, 1]) {
    const start = bermVerts.length / 3;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      const d = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
      for (const [o, h] of [
        [half + 0.4, -0.4],
        [half + 1.6, 1.5],
        [half + 2.8, -0.4],
      ] as const) {
        const x = pts[i].x - d.y * o * side;
        const z = pts[i].z + d.x * o * side;
        const ok = opts.berm(x, z, i, n);
        bermVerts.push(x, heightAt(x, z) + (ok ? h : -1.2), z);
      }
      count++;
    }
    for (let i = 0; i < count - 1; i++) {
      for (let k = 0; k < 2; k++) {
        const a = start + i * 3 + k;
        bermIdx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    }
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.Float32BufferAttribute(bermVerts, 3));
  bg.setIndex(bermIdx);
  bg.computeVertexNormals();
  const berm = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ color: '#7a5537', roughness: 1, side: THREE.DoubleSide }));
  berm.receiveShadow = true;
  berm.castShadow = true;
  berm.userData.noPick = true;
  group.add(berm);
  return group;
}
