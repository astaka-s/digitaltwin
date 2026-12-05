/**
 * Site rasters, fetched at start-up straight from the online tile services and
 * resampled onto the scene's local metre grid: elevation (for every placed
 * asset and the earthworks), a low-resolution imagery mosaic (analytics plan
 * view) and a vegetation-density mask derived from it. They cover only the site
 * area; the 3D ground itself streams as map tiles (see terrain/Terrain.ts).
 *
 * Loaded once, before any scene module is imported, so layout and terrain code
 * can sample them synchronously.
 */
import { latToTileY, lonToTileX, sceneToLatLon, SITE_ORIGIN } from '../core/geo';

/** Online sources: XYZ tiles, both CORS-enabled. */
export const TILE_SOURCES = {
  imagery: (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  /** Terrarium-encoded heights: (R·256 + G + B/256) − 32768 m. */
  elevation: (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  imageryMaxZoom: 17,
  elevationMaxZoom: 14,
};
export const ATTRIBUTION = 'Imagery © Esri, Maxar, Earthstar Geographics · Elevation: AWS Terrain Tiles (SRTM, Copernicus)';

/** Site area in scene metres (x east, z south of the pit centre): where earthworks are modelled. */
export const SITE_BOUNDS = { minX: -2400, maxX: 4400, minZ: -1900, maxZ: 15200 };
const CELL = 10; // m
const IMG_ZOOM = 14; // ≈ 9.5 m/px imagery
const DEM_ZOOM = 12; // ≈ 38 m elevation pixels (the source is ~30 m data); 6 tiles from a slow host

export interface SiteRasters {
  bounds: typeof SITE_BOUNDS;
  demW: number;
  demH: number;
  cell: number;
  /** Metres above sea level, rows north → south. */
  dem: Float32Array;
  /** 0–255 vegetation density, same grid as the DEM. */
  veg: Uint8Array;
  /** Imagery on the same grid (north at the top), for 2D plan views. */
  imagery: HTMLCanvasElement;
  attribution: string;
}

let data: SiteRasters | null = null;

export function site(): SiteRasters {
  if (!data) throw new Error('Site rasters not loaded: call loadSite() first');
  return data;
}

// ── Tile fetching ────────────────────────────────────────────────────────

export async function fetchBitmap(url: string, priority: RequestPriority = 'auto') {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { mode: 'cors', priority });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      const blob = await r.blob();
      return { bitmap: await createImageBitmap(blob, { colorSpaceConversion: 'none' }), bytes: blob.size };
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
    }
  }
}

let scratch: OffscreenCanvasRenderingContext2D | null = null;
function pixels(bitmap: ImageBitmap) {
  scratch ??= new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
  scratch.clearRect(0, 0, 256, 256);
  scratch.drawImage(bitmap, 0, 0, 256, 256);
  return scratch.getImageData(0, 0, 256, 256).data;
}

/** Decode a Terrarium tile to metres (256 × 256, rows north → south). */
export function decodeTerrarium(bitmap: ImageBitmap) {
  const px = pixels(bitmap);
  const out = new Float32Array(256 * 256);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
  return out;
}

const demCache = new Map<string, Promise<Float32Array | null>>();
/** A decoded Terrarium tile (shared, cached; null if it failed to load). */
export function elevationTile(z: number, x: number, y: number, priority: RequestPriority = 'auto') {
  const key = `${z}/${x}/${y}`;
  let p = demCache.get(key);
  if (!p) {
    p = fetchBitmap(TILE_SOURCES.elevation(z, x, y), priority)
      .then(({ bitmap }) => {
        const d = decodeTerrarium(bitmap);
        bitmap.close();
        return d;
      })
      .catch(() => null);
    demCache.set(key, p);
    if (demCache.size > 200) demCache.delete(demCache.keys().next().value!);
  }
  return p;
}

/** Warm the coarse elevation the streamed ground starts from (zooms 7–8 around the site): the elevation host is slow to reach. */
function prefetchCoarseElevation() {
  for (let z = 7; z <= 8; z++) {
    const cx = lonToTileX(SITE_ORIGIN.lon, z);
    const cy = latToTileY(SITE_ORIGIN.lat, z);
    const r = 2 ** (z - 9) * 1.5; // the 3 × 3 block of zoom-9 roots
    for (let y = Math.floor(cy - r); y <= Math.floor(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.floor(cx + r); x++) elevationTile(z, x, y, 'low');
  }
}

/** Esri serves a flat grey "Map data not yet available" tile past its deepest imagery. */
export function isPlaceholderTile(bitmap: ImageBitmap, bytes: number) {
  if (bytes > 6000) return false;
  const px = pixels(bitmap);
  for (let i = 0; i < px.length; i += 4 * 97) {
    const r = px[i];
    if (Math.abs(r - px[i + 1]) > 4 || Math.abs(r - px[i + 2]) > 4 || r < 180) return false;
  }
  return true;
}

/** Every tile covering the site at `z`, stitched into one mosaic. */
async function mosaic(url: (z: number, x: number, y: number) => string, z: number, tick: () => void) {
  const nw = sceneToLatLon(SITE_BOUNDS.minX, SITE_BOUNDS.minZ);
  const se = sceneToLatLon(SITE_BOUNDS.maxX, SITE_BOUNDS.maxZ);
  const tx0 = Math.floor(lonToTileX(nw.lon, z));
  const tx1 = Math.floor(lonToTileX(se.lon, z));
  const ty0 = Math.floor(latToTileY(nw.lat, z));
  const ty1 = Math.floor(latToTileY(se.lat, z));
  const c = document.createElement('canvas');
  c.width = (tx1 - tx0 + 1) * 256;
  c.height = (ty1 - ty0 + 1) * 256;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const jobs: Promise<void>[] = [];
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++)
      jobs.push(
        fetchBitmap(url(z, tx, ty)).then(({ bitmap }) => {
          g.drawImage(bitmap, (tx - tx0) * 256, (ty - ty0) * 256);
          bitmap.close();
          tick();
        }),
      );
  await Promise.all(jobs);
  return { px: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height, ox: tx0 * 256, oy: ty0 * 256, n: jobs.length };
}

function tileCount(z: number) {
  const nw = sceneToLatLon(SITE_BOUNDS.minX, SITE_BOUNDS.minZ);
  const se = sceneToLatLon(SITE_BOUNDS.maxX, SITE_BOUNDS.maxZ);
  return (Math.floor(lonToTileX(se.lon, z)) - Math.floor(lonToTileX(nw.lon, z)) + 1) * (Math.floor(latToTileY(se.lat, z)) - Math.floor(latToTileY(nw.lat, z)) + 1);
}

/** Box blur, radius r cells, applied twice (≈ gaussian). */
function blur(a: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(a.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += a[j * w + Math.min(w - 1, Math.max(0, i + k))];
        tmp[j * w + i] = s / (2 * r + 1);
      }
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, j + k)) * w + i];
        a[j * w + i] = s / (2 * r + 1);
      }
  }
  return a;
}

export async function loadSite(onProgress?: (p: number) => void): Promise<SiteRasters> {
  if (data) return data;
  const total = tileCount(IMG_ZOOM) + tileCount(DEM_ZOOM);
  let done = 0;
  const tick = () => onProgress?.(++done / total);
  const [elev, img] = await Promise.all([
    mosaic(TILE_SOURCES.elevation, DEM_ZOOM, tick).then((m) => (prefetchCoarseElevation(), m)),
    mosaic(TILE_SOURCES.imagery, IMG_ZOOM, tick),
  ]);

  const { minX, maxX, minZ, maxZ } = SITE_BOUNDS;
  const W = Math.round((maxX - minX) / CELL);
  const H = Math.round((maxZ - minZ) / CELL);
  const dem = new Float32Array(W * H);
  const imgOut = new ImageData(W, H);
  type Mosaic = typeof elev;
  /** Bilinear sample of a mosaic at global pixel (gx, gy): fills `out` with its RGB. */
  const bilinear = (m: Mosaic, gx: number, gy: number, out: number[]) => {
    const fx = Math.min(Math.max(gx - m.ox - 0.5, 0), m.w - 1.001);
    const fy = Math.min(Math.max(gy - m.oy - 0.5, 0), m.h - 1.001);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const u = fx - x0;
    const v = fy - y0;
    const k = y0 * m.w + x0;
    out[0] = out[1] = out[2] = 0;
    const idx = [k, k + 1, k + m.w, k + m.w + 1];
    const wts = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    for (let q = 0; q < 4; q++) for (let c = 0; c < 3; c++) out[c] += wts[q] * m.px[idx[q] * 4 + c];
  };
  const terr = [0, 0, 0];
  const rgb = [0, 0, 0];
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const { lat, lon } = sceneToLatLon(minX + (i + 0.5) * CELL, minZ + (j + 0.5) * CELL);
      const tx = lonToTileX(lon, 0) * 256;
      const ty = latToTileY(lat, 0) * 256;
      bilinear(elev, tx * 2 ** DEM_ZOOM, ty * 2 ** DEM_ZOOM, terr);
      bilinear(img, tx * 2 ** IMG_ZOOM, ty * 2 ** IMG_ZOOM, rgb);
      const o = j * W + i;
      // Terrarium decoding is linear in the channels, so interpolating them first is exact.
      dem[o] = terr[0] * 256 + terr[1] + terr[2] / 256 - 32768;
      imgOut.data[o * 4] = rgb[0];
      imgOut.data[o * 4 + 1] = rgb[1];
      imgOut.data[o * 4 + 2] = rgb[2];
      imgOut.data[o * 4 + 3] = 255;
    }
  }
  // ~30 m source data on a 10 m grid: smooth the stair-stepping out.
  blur(dem, W, H, 1);

  // Vegetation density: excess-green index of dark, green pixels.
  const vegF = new Float32Array(W * H);
  for (let o = 0; o < vegF.length; o++) {
    const r = imgOut.data[o * 4] / 255;
    const g = imgOut.data[o * 4 + 1] / 255;
    const b = imgOut.data[o * 4 + 2] / 255;
    const exg = 2 * g - r - b;
    const bright = (r + g + b) / 3;
    vegF[o] = Math.min(1, Math.max(0, (exg - 0.02) / 0.12)) * Math.min(1, Math.max(0, (0.55 - bright) / 0.25));
  }
  blur(vegF, W, H, 1);
  const veg = new Uint8Array(W * H);
  for (let o = 0; o < veg.length; o++) veg[o] = dem[o] < 0.5 ? 0 : Math.round(vegF[o] * 255);

  const imagery = document.createElement('canvas');
  imagery.width = W;
  imagery.height = H;
  imagery.getContext('2d')!.putImageData(imgOut, 0, 0);

  data = { bounds: SITE_BOUNDS, demW: W, demH: H, cell: CELL, dem, veg, imagery, attribution: ATTRIBUTION };
  return data;
}

function sample(arr: ArrayLike<number>, x: number, z: number) {
  const d = site();
  const fx = Math.min(Math.max((x - d.bounds.minX) / d.cell - 0.5, 0), d.demW - 1.001);
  const fz = Math.min(Math.max((z - d.bounds.minZ) / d.cell - 0.5, 0), d.demH - 1.001);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const k = j * d.demW + i;
  const a = arr[k];
  const b = arr[k + 1];
  const c = arr[k + d.demW];
  const e = arr[k + d.demW + 1];
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v;
}

/** Ground elevation above sea level (m), bilinear. */
export const demAt = (x: number, z: number) => sample(site().dem, x, z);
/** Vegetation density 0–1 from the imagery. */
export const vegAt = (x: number, z: number) => sample(site().veg, x, z) / 255;
