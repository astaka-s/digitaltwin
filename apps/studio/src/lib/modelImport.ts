import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { MeshoptDecoder as ThreeMeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { WebIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cloneDocument, dedup, flatten, join, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import type { ModelNormalise } from '@platform/contracts';

/**
 * Turning an uploaded model into one the twin can draw a lot of: read it
 * (glTF/GLB, OBJ, STL, FBX), put it in site units and axes (metres, y up, +x
 * forward, origin on the ground under its centre), then optimise it (merge
 * duplicate data and parts, compress geometry, cap textures at 2048 px) and
 * make a lighter copy for distance. Everything runs in the browser.
 */

export const MODEL_FORMATS = ['glb', 'gltf', 'obj', 'stl', 'fbx'];
export const NEEDS_SERVER = ['ifc', 'dwg', 'dgn', 'rvt', 'skp', '3ds', 'dae', 'step', 'stp'];

export const ext = (name: string) => name.split('.').pop()!.toLowerCase();

export interface LoadedModel {
  root: THREE.Object3D;
  name: string;
  format: string;
  bytes: number;
  main: File;
}

/** Read the main model file, with its companion files (.bin, textures, .mtl) picked at the same time. */
export async function loadModelFiles(files: File[]): Promise<LoadedModel> {
  const main = files.find((f) => MODEL_FORMATS.includes(ext(f.name)));
  if (!main) {
    const other = files.find((f) => NEEDS_SERVER.includes(ext(f.name)));
    if (other)
      throw new Error(
        `${ext(other.name).toUpperCase()} files are converted to glTF on a server (IfcConvert or the on-site agent, phase 6), not in the browser. Export glTF/GLB, FBX or OBJ from your CAD or BIM tool, or convert first.`,
      );
    throw new Error('Pick a GLB, glTF, OBJ, STL or FBX file (with its .bin, .mtl and texture files if it has them).');
  }
  const urls = new Map<string, string>();
  for (const f of files) urls.set(f.name.toLowerCase(), URL.createObjectURL(f));
  const manager = new THREE.LoadingManager();
  // Companion files are found by name, wherever the model's paths point.
  manager.setURLModifier((url) => {
    const name = decodeURIComponent(url.split(/[\\/]/).pop() ?? url).toLowerCase();
    return urls.get(name) ?? url;
  });
  const url = urls.get(main.name.toLowerCase())!;
  const format = ext(main.name);
  try {
    let root: THREE.Object3D;
    if (format === 'glb' || format === 'gltf') {
      const l = new GLTFLoader(manager).setMeshoptDecoder(ThreeMeshoptDecoder);
      root = (await l.loadAsync(url)).scene;
    } else if (format === 'obj') {
      const l = new OBJLoader(manager);
      const mtl = files.find((f) => ext(f.name) === 'mtl');
      if (mtl) {
        const mats = await new MTLLoader(manager).loadAsync(urls.get(mtl.name.toLowerCase())!);
        mats.preload();
        l.setMaterials(mats);
      }
      root = await l.loadAsync(url);
    } else if (format === 'stl') {
      const geo = await new STLLoader(manager).loadAsync(url);
      geo.computeVertexNormals();
      root = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: geo.hasAttribute('color') ? '#ffffff' : '#b9b4a8', vertexColors: geo.hasAttribute('color'), roughness: 0.7 }));
    } else {
      root = await new FBXLoader(manager).loadAsync(url);
    }
    // Phong/Lambert (OBJ, FBX) become standard materials so they export to glTF.
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const conv = (mat: THREE.Material) => {
        if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) return mat;
        const p = mat as THREE.MeshPhongMaterial;
        return new THREE.MeshStandardMaterial({ name: p.name, color: p.color ?? new THREE.Color('#cccccc'), map: p.map ?? null, transparent: p.transparent, opacity: p.opacity, roughness: 0.7, metalness: 0.05, side: p.side, vertexColors: p.vertexColors });
      };
      m.material = Array.isArray(m.material) ? m.material.map(conv) : conv(m.material);
    });
    return { root, name: main.name, format, bytes: files.reduce((n, f) => n + f.size, 0), main };
  } finally {
    // Textures are decoded by now.
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 2000);
  }
}

/** The file's size in its own units and axes, to guess what it was made in. */
export function guessNormalise(root: THREE.Object3D, format: string): ModelNormalise {
  const b = new THREE.Box3().setFromObject(root);
  const s = b.getSize(new THREE.Vector3());
  const big = Math.max(s.x, s.y, s.z);
  // Models bigger than 2 km are almost always millimetres (or centimetres for FBX).
  const unit = big > 2000 ? (format === 'fbx' && big < 200_000 ? 0.01 : 0.001) : format === 'fbx' && big > 300 ? 0.01 : 1;
  // STL and millimetre exports come from CAD, which is Z-up; glTF is Y-up by definition. The preview shows if this is wrong.
  const up: ModelNormalise['up'] = format === 'stl' || (unit === 0.001 && format !== 'glb' && format !== 'gltf') ? 'z' : 'y';
  return { unit, up, forward: '+x', pivot: 'base' };
}

/** The model in site units and axes, wrapped so the file's own transforms stay as they are. */
export function normalise(root: THREE.Object3D, n: ModelNormalise) {
  const inner = new THREE.Group();
  inner.add(root.clone(true));
  if (n.up === 'z') inner.rotation.x = -Math.PI / 2;
  const axes = new THREE.Group();
  axes.add(inner);
  axes.rotation.y = { '+x': 0, '-x': Math.PI, '+z': Math.PI / 2, '-z': -Math.PI / 2 }[n.forward];
  axes.scale.setScalar(n.unit);
  const out = new THREE.Group();
  out.name = 'model';
  out.add(axes);
  out.updateMatrixWorld(true);
  if (n.pivot === 'base') {
    const b = new THREE.Box3().setFromObject(out);
    const c = b.getCenter(new THREE.Vector3());
    axes.position.set(-c.x, -b.min.y, -c.z);
    out.updateMatrixWorld(true);
  }
  return out;
}

export function modelStats(root: THREE.Object3D) {
  let triangles = 0;
  let meshes = 0;
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      materials.add(mat);
      for (const v of Object.values(mat)) if ((v as THREE.Texture)?.isTexture) textures.add(v as THREE.Texture);
    }
  });
  root.updateMatrixWorld(true);
  const s = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  return { triangles: Math.round(triangles), meshes, materials: materials.size, textures: textures.size, size: [round(s.x), round(s.z), round(s.y)] as [number, number, number] };
}

const round = (v: number) => Math.round(v * 100) / 100;

let io: Promise<WebIO> | null = null;
const getIO = () =>
  (io ??= Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]).then(() =>
    new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder }),
  ));

const triCount = (doc: Document) => {
  let n = 0;
  for (const m of doc.getRoot().listMeshes())
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      n += (idx ? idx.getCount() : (p.getAttribute('POSITION')?.getCount() ?? 0)) / 3;
    }
  return Math.round(n);
};

export interface Optimised {
  glb: Uint8Array;
  triangles: number;
  lod: { glb: Uint8Array; triangles: number } | null;
  steps: string[];
}

/** Export the normalised model and optimise it; the light copy is made when the model is detailed enough to need one. */
export async function optimise(model: THREE.Object3D, onStep?: (s: string) => void): Promise<Optimised> {
  const steps: string[] = [];
  const step = (s: string) => {
    steps.push(s);
    onStep?.(s);
  };
  step('Exporting to glTF (textures capped at 2048 px)');
  const raw = (await new GLTFExporter().parseAsync(model, { binary: true, maxTextureSize: 2048, onlyVisible: true })) as ArrayBuffer;
  const io = await getIO();
  const doc = await io.readBinary(new Uint8Array(raw));
  const before = triCount(doc);
  step('Merging duplicate data and parts that share a material');
  await doc.transform(dedup(), flatten(), join({ keepNamed: false }), weld(), prune());
  const triangles = triCount(doc);
  let lod: Optimised['lod'] = null;
  if (triangles > 3000) {
    step('Making a light copy for distance (about a quarter of the triangles)');
    const low = cloneDocument(doc);
    await low.transform(simplify({ simplifier: MeshoptSimplifier, ratio: 0.25, error: 0.01 }), prune());
    await low.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    lod = { glb: await io.writeBinary(low), triangles: triCount(low) };
  }
  step('Compressing geometry (meshopt)');
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const glb = await io.writeBinary(doc);
  step(`Done: ${before.toLocaleString()} → ${triangles.toLocaleString()} triangles${lod ? `, light copy ${lod.triangles.toLocaleString()}` : ''}`);
  return { glb, triangles, lod, steps };
}

/** Load an optimised GLB back (what the Console will draw). */
export async function parseGlb(data: ArrayBuffer): Promise<THREE.Group> {
  const l = new GLTFLoader().setMeshoptDecoder(ThreeMeshoptDecoder);
  return (await l.parseAsync(data, '')).scene;
}

// ───────────────────────── sample models ─────────────────────────

/**
 * Small models made here, so the library can be tried without files. They are
 * simple shapes, clearly named as samples; real sites upload their own.
 */
export const SAMPLES: { id: string; label: string; make: () => THREE.Object3D }[] = [
  {
    id: 'genset',
    label: 'Generator set (sample)',
    make: () => {
      const g = new THREE.Group();
      const body = mat('#2f6f4e', 0.55);
      g.add(box(6.1, 2.6, 2.44, body, 0, 1.3, 0));
      g.add(box(6.2, 0.2, 2.5, mat('#1d1f22', 0.8), 0, 0.1, 0));
      for (const x of [-2, 0, 2]) g.add(box(1.2, 1.6, 0.04, mat('#25553c', 0.6), x, 1.4, 1.24));
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.4, 16), mat('#6b6b6b', 0.4, 0.6));
      stack.position.set(2.3, 3.2, 0.6);
      g.add(stack);
      return g;
    },
  },
  {
    id: 'fuel-tank',
    label: 'Fuel tank, 50 kL (sample)',
    make: () => {
      const g = new THREE.Group();
      const t = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 9, 32).rotateZ(Math.PI / 2), mat('#e7e3d8', 0.5));
      t.position.y = 2.2;
      g.add(t);
      for (const x of [-3, 0, 3]) g.add(box(0.4, 1.0, 2.6, mat('#555b60', 0.6, 0.4), x, 0.5, 0));
      g.add(box(0.8, 0.8, 0.8, mat('#c43c2c', 0.5), 4.8, 1.6, 1.4));
      return g;
    },
  },
  {
    id: 'office',
    label: 'Site office, 2 storey (sample)',
    make: () => {
      const g = new THREE.Group();
      g.add(box(12, 2.9, 3, mat('#d9d4c7', 0.7), 0, 1.45, 0));
      g.add(box(12, 2.9, 3, mat('#d9d4c7', 0.7), 0, 4.35, 0));
      for (let i = -5; i <= 5; i += 2) for (const y of [1.6, 4.5]) g.add(box(1.1, 1, 0.05, mat('#4b6b80', 0.15, 0.3), i, y, 1.52));
      g.add(box(1.2, 0.15, 8, mat('#6d6d6d', 0.6), 6.8, 2.95, 1.5));
      return g;
    },
  },
  {
    id: 'haul-truck',
    label: 'Haul truck, low-poly (sample)',
    make: () => {
      // +x forward; about 6.3 × 3.7 × 4.6 m like the fleet spec.
      const g = new THREE.Group();
      const paint = mat('#d9a400', 0.45);
      g.add(box(4.2, 1.6, 3.6, paint, -0.6, 3.2, 0)); // tray
      g.add(box(1.4, 1.2, 1.4, paint, 2.2, 3.4, 0.9)); // cab
      g.add(box(1.3, 0.6, 1.3, mat('#22333e', 0.1, 0.2), 2.25, 3.6, 0.9));
      g.add(box(6.2, 0.7, 2.2, mat('#2a2a2a', 0.7), 0, 1.9, 0)); // frame
      for (const x of [-2.1, 2.1]) for (const z of [-1.4, 1.4]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.75, 20).rotateX(Math.PI / 2), mat('#1b1b1b', 0.9));
        w.position.set(x, 0.85, z);
        g.add(w);
      }
      return g;
    },
  },
];

function mat(c: string, roughness: number, metalness = 0.05) {
  return new THREE.MeshStandardMaterial({ color: c, roughness, metalness });
}
function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  return b;
}
