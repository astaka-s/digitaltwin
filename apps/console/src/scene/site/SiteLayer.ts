import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AssetDef, GeofenceDef, PackageDef, PlacementDef } from '@platform/contracts';
import { heightAt } from '../terrain/heightfield';
import { surveyChanged } from '../terrain/survey';
import type { TerrainUniforms } from '../terrain/terrainShader';
import type { Zone, ZoneContext } from '../core/zone';
import type { VehicleView } from '../../twin/sceneData';
import { assets } from '../../twin/platform';

/**
 * What the Studio's Site & 3D tab defines, drawn in the twin: library models
 * for whole fleets (replacing the built-in trucks), fixed assets placed on the
 * site, uploaded imagery and elevation draped on the ground, and geofences.
 * Files come from the asset library by key; keys never change meaning, so a
 * loaded file is kept for as long as it is used.
 */

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const textures = new THREE.TextureLoader();

export async function loadModel(key: string): Promise<THREE.Group | null> {
  const blob = await assets.get(key);
  if (!blob) return null;
  const gltf = await loader.parseAsync(await blob.arrayBuffer(), '');
  return gltf.scene;
}

async function loadTexture(key: string): Promise<THREE.Texture | null> {
  const blob = await assets.get(key);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  try {
    const t = await textures.loadAsync(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One fleet type drawn with a library model: one instanced mesh per material. */
interface CustomFleet {
  type: string;
  key: string;
  scale: number;
  meshes: THREE.InstancedMesh[];
  ids: string[];
}

const FENCE_COLOURS: Record<GeofenceDef['kind'], string> = { exclusion: '#ff453a', speed: '#ffb020', area: '#33d1ff' };

export class SiteLayer implements Zone {
  readonly name = 'Site layer';
  readonly root = new THREE.Group();
  readonly placed = new THREE.Group();
  readonly fences = new THREE.Group();
  private fleets = new Map<string, CustomFleet>();
  private placedKey = '';
  private fenceKey = '';
  private layerKey = '';
  private gen = 0;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private s = new THREE.Vector3();
  private positions = new Map<string, THREE.Vector3>();
  /** Called after built-in parts must be shown or hidden for a type. */
  onBuiltinVisibility: (type: string, visible: boolean) => void = () => {};

  constructor(
    private terrain: TerrainUniforms,
    private fleetOf: (type: string, ctx: ZoneContext) => VehicleView[],
  ) {
    this.root.name = 'site-layer';
    this.fences.name = 'geofences';
    this.fences.userData.overlay = true;
    this.root.add(this.placed, this.fences);
  }

  /** Apply the published site definition (only what changed is rebuilt). */
  load(def: PackageDef) {
    const site = def.site;
    const byId = new Map((site?.assets ?? []).map((a) => [a.id, a]));
    const gen = ++this.gen;
    void this.loadFleets(def, byId, gen);
    void this.loadPlacements(site?.placements ?? [], byId, gen);
    this.loadFences(site?.geofences ?? []);
    void this.loadLayers(site?.layers ?? {}, byId, gen);
  }

  // ───────────────────────── fleets ─────────────────────────

  private async loadFleets(def: PackageDef, byId: Map<string, AssetDef>, gen: number) {
    const wanted = new Map<string, { key: string; scale: number }>();
    for (const t of def.objectTypes) {
      const r = t.render3d;
      // Types with a display are drawn per object by ObjectMarkers.
      if (r?.kind !== 'model' || t.display) continue;
      const a = byId.get(r.assetId);
      if (a?.kind === 'model') wanted.set(t.id, { key: a.file.key, scale: r.scale ?? 1 });
    }
    for (const [type, f] of [...this.fleets]) {
      const w = wanted.get(type);
      if (w && w.key === f.key && w.scale === f.scale) continue;
      for (const m of f.meshes) {
        this.root.remove(m);
        m.geometry.dispose();
      }
      this.fleets.delete(type);
      if (!w) this.onBuiltinVisibility(type, true);
    }
    for (const [type, w] of wanted) {
      if (this.fleets.has(type)) continue;
      const model = await loadModel(w.key).catch((e) => (console.warn(`Model for ${type} did not load`, e), null));
      if (gen !== this.gen || !model) continue;
      const meshes = instanced(model, 64);
      for (const m of meshes) {
        m.name = `fleet-${type}`;
        m.count = 0;
        this.root.add(m);
      }
      this.fleets.set(type, { type, key: w.key, scale: w.scale, meshes, ids: [] });
      this.onBuiltinVisibility(type, false);
    }
  }

  update(_dt: number, ctx: ZoneContext) {
    for (const f of this.fleets.values()) {
      const list = this.fleetOf(f.type, ctx);
      f.ids = list.map((v) => v.id);
      this.s.setScalar(f.scale);
      list.forEach((t, i) => {
        if (i >= 64) return;
        const yaw = Math.atan2(-t.dir.z, t.dir.x);
        const pitch = Math.asin(THREE.MathUtils.clamp(t.dir.y, -0.5, 0.5));
        this.e.set(0, yaw, pitch, 'YZX');
        this.q.setFromEuler(this.e);
        this.m4.compose(t.pos, this.q, this.s);
        for (const m of f.meshes) m.setMatrixAt(i, this.m4);
      });
      for (const m of f.meshes) {
        m.count = Math.min(64, list.length);
        m.userData.instanceIds = f.ids;
        m.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /** Types drawn with a library model (the built-in parts of these are hidden). */
  customTypes() {
    return [...this.fleets.keys()];
  }

  // ───────────────────────── placements ─────────────────────────

  private async loadPlacements(list: PlacementDef[], byId: Map<string, AssetDef>, gen: number) {
    const shown = list.filter((p) => p.enabled && byId.get(p.assetId)?.kind === 'model');
    const key = JSON.stringify(shown.map((p) => [p, byId.get(p.assetId)!.file.key, byId.get(p.assetId)!.model?.lod?.key]));
    if (key === this.placedKey) return;
    this.placedKey = key;
    const models = new Map<string, THREE.Group | null>();
    for (const p of shown) {
      const a = byId.get(p.assetId)!;
      for (const k of [a.file.key, a.model?.lod?.key]) if (k && !models.has(k)) models.set(k, await loadModel(k).catch(() => null));
    }
    if (gen !== this.gen) return;
    for (const c of [...this.placed.children]) {
      this.placed.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    this.positions.clear();
    for (const p of shown) {
      const a = byId.get(p.assetId)!;
      const full = models.get(a.file.key);
      if (!full) continue;
      const lod = new THREE.LOD();
      lod.addLevel(full.clone(), 0);
      const low = a.model?.lod && models.get(a.model.lod.key);
      if (low) lod.addLevel(low.clone(), Math.max(120, (a.model?.size[0] ?? 10) * p.scale * 25));
      const g = new THREE.Group();
      g.add(lod);
      const y = p.y ?? footprintGround(p, a);
      g.position.set(p.x, y, p.z);
      // Heading is a compass bearing of the model's front (+x): 0 = north (−z), 90 = east (+x).
      g.rotation.set(THREE.MathUtils.degToRad(p.roll ?? 0), THREE.MathUtils.degToRad(90 - p.heading), THREE.MathUtils.degToRad(p.pitch ?? 0), 'YZX');
      g.scale.setScalar(p.scale);
      g.name = `placed-${p.id}`;
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
        if (p.objectId) {
          o.userData.entityId = p.objectId;
          o.userData.entityKind = 'machine';
        } else o.userData.noPick = true;
      });
      this.placed.add(g);
      this.positions.set(p.objectId ?? p.id, g.position.clone());
    }
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const p = this.positions.get(id);
    if (!p) return false;
    out.copy(p);
    return true;
  }

  // ───────────────────────── geofences ─────────────────────────

  private loadFences(list: GeofenceDef[]) {
    const shown = list.filter((f) => f.enabled && f.points.length >= 3);
    const key = JSON.stringify(shown);
    if (key === this.fenceKey) return;
    this.fenceKey = key;
    for (const c of [...this.fences.children]) {
      this.fences.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
    for (const f of shown) {
      const pts: THREE.Vector3[] = [];
      const ring = [...f.points, f.points[0]];
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, z0] = ring[i];
        const [x1, z1] = ring[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 4));
        for (let k = 0; k < n; k++) {
          const x = x0 + ((x1 - x0) * k) / n;
          const z = z0 + ((z1 - z0) * k) / n;
          pts.push(new THREE.Vector3(x, heightAt(x, z), z));
        }
      }
      pts.push(pts[0].clone());
      const colour = new THREE.Color(FENCE_COLOURS[f.kind]);
      // A low translucent curtain along the boundary, brighter at the top edge.
      const h = f.kind === 'exclusion' ? 4 : 2.5;
      const pos: number[] = [];
      const alpha: number[] = [];
      for (const p of pts) {
        pos.push(p.x, p.y, p.z, p.x, p.y + h, p.z);
        alpha.push(0.38, 0.04);
      }
      const idx: number[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('alpha', new THREE.Float32BufferAttribute(alpha, 1));
      geo.setIndex(idx);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { uColor: { value: colour } },
        vertexShader: 'attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA); }',
      });
      const curtain = new THREE.Mesh(geo, mat);
      curtain.name = `geofence-${f.id}`;
      curtain.renderOrder = 5;
      curtain.userData.noPick = true;
      curtain.userData.noXray = true;
      curtain.frustumCulled = false;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => p.clone().setY(p.y + 0.4))), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.9 }));
      line.userData.noPick = true;
      line.userData.noXray = true;
      this.fences.add(curtain, line);
    }
  }

  // ───────────────────────── imagery and elevation ─────────────────────────

  private async loadLayers(layers: NonNullable<PackageDef['site']>['layers'], byId: Map<string, AssetDef>, gen: number) {
    const img = layers.imagery ? byId.get(layers.imagery) : undefined;
    const dem = layers.elevation ? byId.get(layers.elevation) : undefined;
    surveyChanged(dem?.kind === 'elevation' ? (dem.raster?.grid?.key ?? null) : null);
    const key = JSON.stringify([img?.file.key, dem?.file.key, layers.opacity]);
    if (key === this.layerKey) return;
    this.layerKey = key;
    const u = this.terrain;
    const set = async (a: AssetDef | undefined, tex: { value: THREE.Texture | null }, rect: { value: THREE.Vector4 }, op: { value: number }, opacity: number) => {
      if (!a?.raster) {
        op.value = 0;
        return;
      }
      const t = await loadTexture(a.file.key).catch(() => null);
      if (gen !== this.gen) return;
      if (!t) {
        op.value = 0;
        return;
      }
      tex.value?.dispose();
      tex.value = t;
      const b = a.raster.bounds;
      rect.value.set(b.minX, b.maxX, b.minZ, b.maxZ);
      op.value = opacity;
    };
    await set(img, u.uOrtho, u.uOrthoRect, u.uOrthoOpacity, layers.opacity ?? 1);
    await set(dem, u.uShade, u.uShadeRect, u.uShadeOpacity, img ? 0.6 : 0.85);
  }
}

/** Lowest terrain under the model's footprint, so it does not float on a slope. */
function footprintGround(p: PlacementDef, a: AssetDef) {
  const [l, w] = a.model?.size ?? [4, 4];
  const r = (Math.max(l, w) * p.scale) / 2;
  let y = heightAt(p.x, p.z);
  for (const [dx, dz] of [
    [r, 0],
    [-r, 0],
    [0, r],
    [0, -r],
  ])
    y = Math.min(y, heightAt(p.x + dx * 0.7, p.z + dz * 0.7));
  return y;
}

/** A model as instanced meshes, one per material, every part baked into model space. */
function instanced(model: THREE.Object3D, max: number): THREE.InstancedMesh[] {
  model.updateMatrixWorld(true);
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.length > 1) {
      // Split multi-material meshes by group.
      for (const g of m.geometry.groups) {
        add(mats[g.materialIndex ?? 0], toNonIndexedRange(m.geometry, g.start, g.count).applyMatrix4(m.matrixWorld));
      }
    } else add(mats[0], m.geometry.clone().applyMatrix4(m.matrixWorld));
  });
  function add(mat: THREE.Material, g: THREE.BufferGeometry) {
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    const list = groups.get(mat) ?? [];
    list.push(g.index ? g.toNonIndexed() : g);
    groups.set(mat, list);
  }
  const out: THREE.InstancedMesh[] = [];
  for (const [mat, list] of groups) {
    // Only attributes every part has can be merged.
    const common = ['position', 'normal', 'uv', 'color'].filter((k) => list.every((g) => g.attributes[k]));
    for (const g of list) for (const k of Object.keys(g.attributes)) if (!common.includes(k)) g.deleteAttribute(k);
    const geo = list.length === 1 ? list[0] : mergeGeometries(list);
    if (!geo) continue;
    const im = new THREE.InstancedMesh(geo, mat, max);
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.userData.fleetModel = true;
    out.push(im);
  }
  return out;
}

function toNonIndexedRange(g: THREE.BufferGeometry, start: number, count: number) {
  const src = g.index ? g.toNonIndexed() : g;
  const out = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(src.attributes)) {
    const attr = a as THREE.BufferAttribute;
    out.setAttribute(k, new THREE.BufferAttribute((attr.array as Float32Array).slice(start * attr.itemSize, (start + count) * attr.itemSize), attr.itemSize, attr.normalized));
  }
  return out;
}
