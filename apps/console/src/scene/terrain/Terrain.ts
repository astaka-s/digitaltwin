/**
 * Streamed ground: a quadtree of Web Mercator map tiles (Esri World Imagery on
 * AWS Terrain Tiles elevation), refined around the viewer and the CCTV cameras
 * and loaded on demand. Inside the site area every vertex comes from
 * `heightAt`, so the pit benches, graded roads and pads are cut into the
 * streamed ground and every placed asset sits exactly on it; outside, the raw
 * elevation tiles are used. A tile stays on screen until all four of its
 * children are ready, so refinement never opens holes.
 */
import * as THREE from 'three';
import { latLonToScene, latToTileY, lonToTileX, SITE_ORIGIN, tileXToLon, tileYToLat } from '../core/geo';
import { patch as focusPatch } from '../core/focusGrade';
import { createTerrainUniforms, patchTerrainMaterial, type TerrainUniforms } from './terrainShader';
import { groundAt, heightAt, originalGroundAt, padD, PADS, PIT, pitInset, roadQuery, SEA_Y, smoothstep, SUMP } from './heightfield';
import { elevationTile, fetchBitmap, isPlaceholderTile, SITE_BOUNDS, TILE_SOURCES } from './siteData';
import { SITE_POINTS } from '../../data/sitePoints';

const C = (hex: string) => new THREE.Color(hex);
const PAL = {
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

const _tmp = new THREE.Color();
/** Earthworks colour and material mask for a vertex inside the site area. */
function siteVertex(x: number, y: number, z: number, ny: number, col: THREE.Color, mask: number[]) {
  const slope = 1 - ny;
  const noise = hash(Math.floor(x / 3), Math.floor(z / 3));
  const cut = Math.max(groundAt(x, z), originalGroundAt(x, z)) - y;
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
  _tmp.copy(PAL.road).lerp(PAL.cleared, noise * 0.2);
  col.lerp(_tmp, roadT);

  const sea = smoothstep(SEA_Y - 0.2, SEA_Y - 1.2, y);
  col.lerp(PAL.seabed, sea);
  col.multiplyScalar(0.9 + noise * 0.2);

  const proc = Math.max(pitW, padW, roadT, sea);
  // Imagery weight: natural ground; cleared rings/shoulders keep a faded image.
  const nat = (1 - proc) * (1 - 0.55 * Math.max(ring * (1 - padW), shoulder * (1 - roadT)));
  mask[0] = roadT;
  mask[1] = pitW;
  mask[2] = padW;
  mask[3] = nat;
  return Math.min(r.d, 40);
}

// ── Tiles ─────────────────────────────────────────────────────────────────

const ROOT_ZOOM = 9; // ≈ 78 km tiles; a 3 × 3 block around the site
const MAX_ZOOM = TILE_SOURCES.imageryMaxZoom; // 17: ≈ 305 m tiles, 1.2 m imagery
const DEM_ZOOM_MAX = 12; // outside the site: ≈ 38 m elevation pixels is plenty
const SITE_MARGIN = 400; // m: blend from site heights to raw tiles inside the site edge
const MAX_LOADS = 16;
const BUILD_BUDGET_MS = 7;
const KEEP_TILES = 420;

type DemTile = Float32Array;

const DATUM = -SEA_Y;
/**
 * Raw elevation (scene y) from a Terrarium tile. The source has no bathymetry
 * (the sea reads 0 m) and a few coastal flats read 0 m too, so a 0 m vertex is
 * sea unless the imagery shows vegetation there; land stays clear of the sea plane.
 */
function outerHeight(dem: DemTile | null, dz: number, dx: number, dy: number, lon: number, lat: number, water: number) {
  if (!dem) return 2 - DATUM;
  const fx = Math.min(Math.max((lonToTileX(lon, dz) - dx) * 256 - 0.5, 0), 254.999);
  const fy = Math.min(Math.max((latToTileY(lat, dz) - dy) * 256 - 0.5, 0), 254.999);
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const u = fx - i;
  const v = fy - j;
  const k = j * 256 + i;
  const h = (dem[k] * (1 - u) + dem[k + 1] * u) * (1 - v) + (dem[k + 256] * (1 - u) + dem[k + 257] * u) * v;
  const land = Math.max(h, 2) - DATUM;
  return h <= 0.3 ? land + (SEA_Y - 10 - land) * smoothstep(0.25, 0.75, water) : land;
}

const MASK = 64;
let maskCtx: OffscreenCanvasRenderingContext2D | null = null;
/** 1 where the imagery is not vegetation (green over blue and red), on a 64 × 64 grid; averaging first ignores glints and boats. Muddy coastal water counts as water. */
function waterMask(bitmap: ImageBitmap) {
  maskCtx ??= new OffscreenCanvas(MASK, MASK).getContext('2d', { willReadFrequently: true })!;
  maskCtx.drawImage(bitmap, 0, 0, MASK, MASK);
  const px = maskCtx.getImageData(0, 0, MASK, MASK).data;
  const m = new Uint8Array(MASK * MASK);
  for (let i = 0; i < m.length; i++) m[i] = px[i * 4 + 1] - px[i * 4 + 2] > 15 && px[i * 4 + 1] > px[i * 4] ? 0 : 1;
  return m;
}

/** 0 outside the site area, 1 more than SITE_MARGIN inside it. */
function siteWeight(x: number, z: number) {
  const b = SITE_BOUNDS;
  return smoothstep(0, SITE_MARGIN, Math.min(x - b.minX, b.maxX - x, z - b.minZ, b.maxZ - z));
}

interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

const PIT_BOX = (() => {
  const xs = SITE_POINTS.pit.map((p) => p.x);
  const zs = SITE_POINTS.pit.map((p) => p.z);
  return { minX: Math.min(...xs) - 150, maxX: Math.max(...xs) + 150, minZ: Math.min(...zs) - 150, maxZ: Math.max(...zs) + 150 };
})();
const overlaps = (a: { minX: number; maxX: number; minZ: number; maxZ: number }, b: typeof a) => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;

class Tile {
  readonly key: string;
  readonly box: Box;
  children: Tile[] | null = null;
  state: 'idle' | 'loading' | 'built' = 'idle';
  mesh: THREE.Mesh | null = null;
  material: THREE.MeshStandardMaterial | null = null;
  ownTex: THREE.Texture | null = null;
  /** Imagery is missing at this zoom (and therefore below it). */
  noImagery = false;
  readonly imagery = { value: null as THREE.Texture | null };
  readonly imgXf = { value: new THREE.Vector4(1, 1, 0, 0) };
  /** Water mask of the tile that owns `imagery` (sampled through `imgXf`). */
  water: Uint8Array | null = null;
  lastUsed = 0;
  split = false;
  pendingData: { dem: DemTile | null; dz: number; dx: number; dy: number; bitmap: ImageBitmap | null } | null = null;

  constructor(
    readonly z: number,
    readonly x: number,
    readonly y: number,
    readonly parent: Tile | null,
  ) {
    this.key = `${z}/${x}/${y}`;
    const nw = latLonToScene(tileYToLat(y, z), tileXToLon(x, z));
    const se = latLonToScene(tileYToLat(y + 1, z), tileXToLon(x + 1, z));
    const py = parent?.box;
    this.box = { minX: nw.x, maxX: se.x, minZ: nw.z, maxZ: se.z, minY: py?.minY ?? SEA_Y - 20, maxY: py?.maxY ?? 120 };
  }

  get size() {
    return this.box.maxX - this.box.minX;
  }
  get inSite() {
    return overlaps(this.box, SITE_BOUNDS);
  }
  /** Fully inside the site, clear of the blend margin: no raw elevation needed. */
  get siteOnly() {
    const b = SITE_BOUNDS;
    const m = SITE_MARGIN;
    return this.box.minX > b.minX + m && this.box.maxX < b.maxX - m && this.box.minZ > b.minZ + m && this.box.maxZ < b.maxZ - m;
  }

  private road: boolean | null = null;
  get inPitBox() {
    return overlaps(this.box, PIT_BOX);
  }
  /** Within ~120 m of a road or pad (sampled once). */
  get nearRoad() {
    if (this.road !== null) return this.road;
    let hit = false;
    if (this.inSite) {
      const n = 24;
      outer: for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n; j++) {
          const x = this.box.minX + (i / n) * (this.box.maxX - this.box.minX);
          const z = this.box.minZ + (j / n) * (this.box.maxZ - this.box.minZ);
          if (roadQuery(x, z).d < 120 || PADS.some((p) => padD(p, x, z) < 1.6)) {
            hit = true;
            break outer;
          }
        }
    }
    return (this.road = hit);
  }

  /**
   * Minimum zoom for this tile given its distance to the viewer: the pit always
   * shows its benches; road corridors (so road meshes and trees sit on the
   * rendered ground) and the rest of the site refine as the viewer approaches.
   */
  minZoom(viewDist: number) {
    if (this.inPitBox) return viewDist < 8000 ? 15 : 14;
    if (!this.inSite) return 0;
    if (this.nearRoad && viewDist < 4000) return 15;
    return viewDist < 8000 ? 14 : 0;
  }

  /** Vertex grid: finer where earthworks need it (benches are 10 m high at a 24 m pitch). */
  get segments() {
    if (!this.inSite || this.z < 14) return 32;
    if (this.inPitBox) return this.z <= 15 ? 128 : 64;
    return this.nearRoad ? 48 : 32;
  }

  ensureChildren() {
    if (this.children) return this.children;
    const z = this.z + 1;
    this.children = [0, 1, 2, 3].map((q) => new Tile(z, this.x * 2 + (q & 1), this.y * 2 + (q >> 1), this));
    return this.children;
  }

  get ready() {
    return this.state === 'built';
  }
}

export interface Viewpoint {
  x: number;
  y: number;
  z: number;
  /** Split while the distance is under `k` tile widths. */
  k: number;
  maxZoom: number;
  /** Tiles outside it refine no further than zoom 10 for this viewpoint. */
  frustum?: THREE.Frustum;
}

const _box3 = new THREE.Box3();

const distTo = (v: Viewpoint, b: Box) =>
  Math.hypot(Math.max(b.minX - v.x, 0, v.x - b.maxX), Math.max(b.minY - v.y, 0, v.y - b.maxY), Math.max(b.minZ - v.z, 0, v.z - b.maxZ));

export class TerrainStreamer {
  readonly group = new THREE.Group();
  readonly uniforms: TerrainUniforms = createTerrainUniforms();
  private roots: Tile[] = [];
  private all = new Set<Tile>();
  private shown = new Set<Tile>();
  private wanted: { t: Tile; pri: number }[] = [];
  private loading = 0;
  private toBuild: Tile[] = [];
  private frame = 0;
  private hq = true;
  private override: THREE.Material | null = null;
  private env = true;
  private blank: THREE.Texture;
  stats = { tiles: 0, vertices: 0, triangles: 0, loaded: 0 };

  constructor() {
    this.group.name = 'terrain';
    const b = SITE_BOUNDS;
    this.uniforms.uSiteRect.value.set(b.minX, b.maxX, b.minZ, b.maxZ);
    const c = new THREE.DataTexture(new Uint8Array([120, 112, 92, 255]), 1, 1);
    c.colorSpace = THREE.SRGBColorSpace;
    c.needsUpdate = true;
    this.blank = c;
    const { lat, lon } = SITE_ORIGIN;
    const cx = Math.floor(lonToTileX(lon, ROOT_ZOOM));
    const cy = Math.floor(latToTileY(lat, ROOT_ZOOM));
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) this.roots.push(new Tile(ROOT_ZOOM, cx + dx, cy + dy, null));
  }

  private mainPending = 1;
  /** Everything the main view asks for is on screen (CCTV-only detail may still be loading). */
  get settled() {
    return this.mainPending === 0;
  }

  /** Off: only tiles over the site area are shown or refined (the shader clips them to its boundary). */
  setEnvironment(on: boolean) {
    this.env = on;
  }

  setDetail(hq: boolean) {
    this.hq = hq;
    for (const t of this.all) if (t.material) this.applyDetail(t.material);
  }

  /** Replace every tile's material (X-ray / thermal grades); null restores them. */
  setOverride(mat: THREE.Material | null) {
    this.override = mat;
    for (const t of this.all) if (t.mesh) t.mesh.material = mat ?? t.material!;
  }

  private applyDetail(m: THREE.MeshStandardMaterial) {
    m.defines ??= {};
    const has = m.defines.TERRAIN_HQ !== undefined;
    if (has === this.hq) return;
    if (this.hq) m.defines.TERRAIN_HQ = '';
    else delete m.defines.TERRAIN_HQ;
    m.needsUpdate = true;
  }

  update(views: Viewpoint[]) {
    this.frame++;
    this.wanted.length = 0;
    const next = new Set<Tile>();
    /** 0: needed for the main view, 1: only for a secondary viewpoint (CCTV), -1: no split. */
    const want = (t: Tile) => {
      if (t.z >= MAX_ZOOM || (!this.env && !t.inSite)) return -1;
      if (t.z < t.minZoom(distTo(views[0], t.box))) return 0;
      const slack = t.split ? 1.15 : 1;
      for (let i = 0; i < views.length; i++) {
        const v = views[i];
        if (t.z >= v.maxZoom || distTo(v, t.box) >= t.size * v.k * slack) continue;
        if (v.frustum && t.z >= 10) {
          const b = t.box;
          if (!v.frustum.intersectsBox(_box3.set(_box3.min.set(b.minX, b.minY, b.minZ), _box3.max.set(b.maxX, b.maxY, b.maxZ)))) continue;
        }
        return i === 0 ? 0 : 1;
      }
      return -1;
    };
    let mainPending = 0;
    const request = (t: Tile, cls: number) => {
      if (cls === 0 && t.state !== 'built') mainPending++;
      if (t.state !== 'idle') return;
      let d = Infinity;
      for (const v of views) d = Math.min(d, distTo(v, t.box));
      this.wanted.push({ t, pri: cls * 1e9 + t.z * 1e6 + Math.min(d, 9.99e5) });
    };
    const visit = (t: Tile) => {
      t.lastUsed = this.frame;
      const cls = want(t);
      if (cls >= 0) {
        const kids = t.ensureChildren();
        if (kids.every((c) => c.ready)) {
          t.split = true;
          for (const c of kids) visit(c);
          return;
        }
        for (const c of kids) request(c, cls);
      }
      t.split = false;
      if (this.env || t.inSite) next.add(t);
    };
    for (const r of this.roots) {
      if (r.ready) visit(r);
      else request(r, 0);
    }
    this.mainPending = mainPending;

    // Swap the displayed set.
    for (const t of this.shown) if (!next.has(t) && t.mesh) this.group.remove(t.mesh);
    for (const t of next) if (!this.shown.has(t) && t.mesh) this.group.add(t.mesh);
    this.shown = next;

    // Start loads, coarse and near first.
    this.wanted.sort((a, b) => a.pri - b.pri);
    for (const { t } of this.wanted) {
      if (this.loading >= MAX_LOADS) break;
      this.load(t);
    }
    this.wanted = this.wanted.filter(({ t }) => t.state === 'idle');

    // Build meshes within a frame budget.
    const t0 = performance.now();
    while (this.toBuild.length && performance.now() - t0 < BUILD_BUDGET_MS) this.build(this.toBuild.shift()!);

    if (this.frame % 60 === 0) this.evict();
    let v = 0;
    let tr = 0;
    for (const t of this.shown) {
      v += t.mesh!.geometry.attributes.position.count;
      tr += t.mesh!.geometry.index!.count / 3;
    }
    this.stats = { tiles: this.shown.size, vertices: v, triangles: tr, loaded: this.all.size };
  }

  private load(t: Tile) {
    t.state = 'loading';
    this.loading++;
    this.all.add(t);
    const parentMissing = t.parent?.noImagery ?? false;
    const img = parentMissing
      ? Promise.resolve(null)
      : fetchBitmap(TILE_SOURCES.imagery(t.z, t.x, t.y))
          .then(({ bitmap, bytes }) => {
            if (isPlaceholderTile(bitmap, bytes)) {
              bitmap.close();
              return null;
            }
            return bitmap;
          })
          .catch(() => null);
    // Two zooms coarser than the tile (64 px across it, two per vertex): one elevation download serves 16 tiles.
    const dz = Math.max(0, Math.min(t.z - 2, DEM_ZOOM_MAX));
    const s = 2 ** (t.z - dz);
    const dx = Math.floor(t.x / s);
    const dy = Math.floor(t.y / s);
    const dem = t.siteOnly ? Promise.resolve(null) : elevationTile(dz, dx, dy);
    // Warm the elevation this tile's children will need, so refinement doesn't wait a round trip per level.
    const cz = Math.max(0, Math.min(t.z - 1, DEM_ZOOM_MAX));
    if (cz > dz && !t.siteOnly) {
      const cs = 2 ** (t.z + 1 - cz);
      for (let q = 0; q < 4; q++) elevationTile(cz, Math.floor((t.x * 2 + (q & 1)) / cs), Math.floor((t.y * 2 + (q >> 1)) / cs), 'low');
    }
    Promise.all([img, dem]).then(([bitmap, d]) => {
      this.loading--;
      if (!bitmap) t.noImagery = true;
      t.pendingData = { dem: d, dz, dx, dy, bitmap };
      this.toBuild.push(t);
    });
  }

  private build(t: Tile) {
    const data = t.pendingData!;
    t.pendingData = null;
    const N = t.segments;
    const { z, x, y } = t;
    const lon0 = tileXToLon(x, z);
    const dLon = (tileXToLon(x + 1, z) - lon0) / N;
    const site = t.inSite;
    const siteOnly = t.siteOnly;

    // Imagery: the tile's own, or the nearest ancestor's matching quarter (with its water mask).
    if (data.bitmap) {
      const tex = new THREE.Texture(data.bitmap);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false;
      tex.anisotropy = 4;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      t.ownTex = tex;
      t.imagery.value = tex;
      t.imgXf.value.set(1, 1, 0, 0);
      t.water = site && siteOnly ? null : waterMask(data.bitmap);
    } else if (t.parent) {
      const p = t.parent;
      const xf = p.imgXf.value;
      t.imagery.value = p.imagery.value;
      t.water = p.water;
      t.imgXf.value.set(xf.x / 2, xf.y / 2, xf.z + (t.x & 1) * (xf.x / 2), xf.w + (t.y & 1) * (xf.y / 2));
    } else t.imagery.value = this.blank;
    const xf = t.imgXf.value;
    const water = t.water;
    /** Bilinear water fraction 0–1 at grid vertex (i, j). */
    const isWater = (i: number, j: number) => {
      if (!water) return 0;
      const fu = Math.min(MASK - 1.001, Math.max(0, ((i / N) * xf.x + xf.z) * MASK - 0.5));
      const fv = Math.min(MASK - 1.001, Math.max(0, ((j / N) * xf.y + xf.w) * MASK - 0.5));
      const u0 = Math.floor(fu);
      const v0 = Math.floor(fv);
      const a = fu - u0;
      const b = fv - v0;
      const k = v0 * MASK + u0;
      return (water[k] * (1 - a) + water[k + 1] * a) * (1 - b) + (water[k + MASK] * (1 - a) + water[k + MASK + 1] * a) * b;
    };

    // Grid with a one-vertex border so normals match across tile edges.
    const R = N + 3;
    const P = new Float32Array(R * R * 3);
    const LL = new Float64Array(R * R * 2);
    for (let j = -1; j <= N + 1; j++) {
      const lat = tileYToLat(y + j / N, z);
      for (let i = -1; i <= N + 1; i++) {
        const lon = lon0 + i * dLon;
        const s = latLonToScene(lat, lon);
        const w = siteOnly ? 1 : site ? siteWeight(s.x, s.z) : 0;
        let h = 0;
        if (w > 0) h += w * heightAt(s.x, s.z);
        if (w < 1) h += (1 - w) * outerHeight(data.dem, data.dz, data.dx, data.dy, lon, lat, isWater(i, j));
        const k = ((j + 1) * R + (i + 1)) * 3;
        P[k] = s.x;
        P[k + 1] = h;
        P[k + 2] = s.z;
        LL[((j + 1) * R + (i + 1)) * 2] = w;
      }
    }

    const row = N + 1;
    const nv = row * row + 4 * row;
    const pos = new Float32Array(nv * 3);
    const nrm = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const msk = new Float32Array(nv * 4);
    const rd = new Float32Array(nv);
    const uv = new Float32Array(nv * 2);
    const c = new THREE.Color();
    const m = [0, 0, 0, 1];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const n = new THREE.Vector3();
    let minY = Infinity;
    let maxY = -Infinity;
    const at = (i: number, j: number) => ((j + 1) * R + (i + 1)) * 3;
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const v = j * row + i;
        const k = at(i, j);
        const px = P[k];
        const py = P[k + 1];
        const pz = P[k + 2];
        a.set(P[at(i + 1, j)] - P[at(i - 1, j)], P[at(i + 1, j) + 1] - P[at(i - 1, j) + 1], P[at(i + 1, j) + 2] - P[at(i - 1, j) + 2]);
        b.set(P[at(i, j + 1)] - P[at(i, j - 1)], P[at(i, j + 1) + 1] - P[at(i, j - 1) + 1], P[at(i, j + 1) + 2] - P[at(i, j - 1) + 2]);
        n.crossVectors(b, a).normalize();
        pos.set([px, py, pz], v * 3);
        nrm.set([n.x, n.y, n.z], v * 3);
        let roadD = 40;
        if (LL[((j + 1) * R + (i + 1)) * 2] > 0) roadD = siteVertex(px, py, pz, n.y, c, m);
        else {
          c.copy(PAL.cleared);
          m[0] = m[1] = m[2] = 0;
          m[3] = 1;
        }
        col.set([c.r, c.g, c.b], v * 3);
        msk.set(m, v * 4);
        rd[v] = roadD;
        uv.set([i / N, j / N], v * 2);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
      }

    // Skirts: hang each edge down so neighbours at other zooms never show a crack.
    const index: number[] = [];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const q = j * row + i;
        index.push(q, q + row, q + 1, q + 1, q + row, q + row + 1);
      }
    const drop = 3 + ((t.box.maxX - t.box.minX) / N) * 0.35;
    const edges = [
      Array.from({ length: row }, (_, i) => i),
      Array.from({ length: row }, (_, i) => N * row + (N - i)),
      Array.from({ length: row }, (_, j) => (N - j) * row),
      Array.from({ length: row }, (_, j) => j * row + N),
    ];
    let sv = row * row;
    for (const e of edges) {
      const base = sv;
      for (const vi of e) {
        pos.set([pos[vi * 3], pos[vi * 3 + 1] - drop, pos[vi * 3 + 2]], sv * 3);
        nrm.set(nrm.subarray(vi * 3, vi * 3 + 3), sv * 3);
        col.set(col.subarray(vi * 3, vi * 3 + 3), sv * 3);
        msk.set(msk.subarray(vi * 4, vi * 4 + 4), sv * 4);
        rd[sv] = rd[vi];
        uv.set(uv.subarray(vi * 2, vi * 2 + 2), sv * 2);
        sv++;
      }
      for (let k = 0; k < e.length - 1; k++) {
        index.push(e[k], e[k + 1], base + k, e[k + 1], base + k + 1, base + k);
        index.push(e[k], base + k, e[k + 1], e[k + 1], base + k, base + k + 1);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aMask', new THREE.BufferAttribute(msk, 4));
    geo.setAttribute('aRoadD', new THREE.BufferAttribute(rd, 1));
    geo.setAttribute('aImgUv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeBoundingSphere();

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    patchTerrainMaterial(mat, this.uniforms, t.imagery, t.imgXf);
    this.applyDetail(mat);
    focusPatch(mat, 'env');
    const mesh = new THREE.Mesh(geo, this.override ?? mat);
    mesh.receiveShadow = true;
    mesh.name = `terrain-${t.key}`;
    mesh.userData.isTerrain = true;
    mesh.matrixAutoUpdate = false;
    t.mesh = mesh;
    t.material = mat;
    t.box.minY = minY;
    t.box.maxY = maxY;
    t.state = 'built';
  }

  /** Drop tiles that have been off screen longest; ancestors of anything loaded are kept. */
  private evict() {
    if (this.all.size <= KEEP_TILES) return;
    const idle = [...this.all].filter((t) => t.ready && t.parent && !this.shown.has(t) && !t.children?.some((c) => c.state !== 'idle') && this.frame - t.lastUsed > 120);
    idle.sort((a, b) => a.lastUsed - b.lastUsed);
    for (const t of idle.slice(0, this.all.size - KEEP_TILES)) {
      t.mesh!.geometry.dispose();
      t.material!.dispose();
      t.ownTex?.dispose();
      (t.ownTex?.image as ImageBitmap | undefined)?.close?.();
      t.mesh = null;
      t.material = null;
      t.ownTex = null;
      t.imagery.value = null;
      t.water = null;
      t.children = null;
      t.split = false;
      t.state = 'idle';
      this.all.delete(t);
    }
  }
}
