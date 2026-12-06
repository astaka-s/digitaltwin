import { fromArrayBuffer } from 'geotiff';
import type { SiteCrsDef } from '@platform/contracts';
import { latLonToSite, utmToLatLon, utmToSite } from '@platform/runtime';

/**
 * Dated imagery (orthophotos) and elevation surveys. GeoTIFFs place
 * themselves (UTM in any zone, or WGS 84 lat/lon); JPG/PNG need a world file
 * (.jgw/.pgw/.wld, UTM of the site's zone) or bounds typed in. Pictures are
 * stored as JPEG up to 4096 px; elevation as a hillshade picture for the twin
 * plus a grid of heights (up to 1024 px) for volumes.
 */

export interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface RasterResult {
  kind: 'imagery' | 'elevation';
  /** What the twin drapes: JPEG (imagery) or PNG (hillshade). */
  picture: Blob;
  /** Elevation only: Float32 heights, row by row from the north-west corner (NaN = no data). */
  grid?: { data: Float32Array; width: number; height: number };
  bounds: Bounds | null;
  width: number;
  height: number;
  elevation?: { min: number; max: number };
  /** How the position was found, or why it was not. */
  placement: string;
}

const MAX_PICTURE = 4096;
const MAX_GRID = 1024;

export const RASTER_FORMATS = ['tif', 'tiff', 'jpg', 'jpeg', 'png'];

/** Site bounds of a box given in a projected or geographic system, from its corners. */
function boundsFrom(corners: [number, number][], toSite: (a: number, b: number) => { x: number; z: number }): Bounds {
  const pts = corners.map(([a, b]) => toSite(a, b));
  return { minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)), minZ: Math.min(...pts.map((p) => p.z)), maxZ: Math.max(...pts.map((p) => p.z)) };
}

/** EPSG code → a function to site coordinates, or null when it is not one we convert. */
function epsgToSite(crs: SiteCrsDef, epsg: number): ((a: number, b: number) => { x: number; z: number }) | null {
  if (epsg === 4326) return (lon, lat) => latLonToSite(crs, lat, lon);
  const north = epsg >= 32601 && epsg <= 32660;
  const south = epsg >= 32701 && epsg <= 32760;
  if (!north && !south) return null;
  const zone = epsg % 100;
  const hemi = north ? 'N' : 'S';
  if (zone === crs.zone && hemi === crs.hemisphere) return (e, n) => utmToSite(crs, e, n);
  // Another zone: through latitude/longitude.
  return (e, n) => {
    const ll = utmToLatLon(e, n, zone, hemi);
    return latLonToSite(crs, ll.lat, ll.lon);
  };
}

export async function importRaster(files: File[], crs: SiteCrsDef, want: 'auto' | 'imagery' | 'elevation'): Promise<RasterResult> {
  const main = files.find((f) => RASTER_FORMATS.includes(f.name.split('.').pop()!.toLowerCase()));
  if (!main) throw new Error('Pick a GeoTIFF, JPG or PNG (with its world file, if it has one).');
  const e = main.name.split('.').pop()!.toLowerCase();
  if (e === 'tif' || e === 'tiff') return importTiff(main, crs, want);
  return importPicture(main, files, crs);
}

async function importTiff(file: File, crs: SiteCrsDef, want: 'auto' | 'imagery' | 'elevation'): Promise<RasterResult> {
  const tiff = await fromArrayBuffer(await file.arrayBuffer());
  const img = await tiff.getImage();
  const W = img.getWidth();
  const H = img.getHeight();
  const spp = img.getSamplesPerPixel();
  const keys = img.getGeoKeys() ?? {};
  const epsg = Number(keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey ?? 0);
  let bounds: Bounds | null = null;
  let placement = 'No position in the file: type the corners below.';
  try {
    const [x0, y0, x1, y1] = img.getBoundingBox();
    const conv = epsgToSite(crs, epsg);
    if (conv) {
      bounds = boundsFrom([[x0, y0], [x1, y0], [x0, y1], [x1, y1]], conv);
      placement = `Placed from the file (EPSG:${epsg}${epsg === 4326 ? ', WGS 84' : `, UTM ${epsg % 100}${epsg < 32700 ? 'N' : 'S'}`}).`;
    } else if (epsg) placement = `The file is in EPSG:${epsg}, which the Studio does not convert yet: type the corners below, or export it in UTM or WGS 84.`;
  } catch {
    /* no geotransform */
  }
  const kind = want !== 'auto' ? want : spp >= 3 ? 'imagery' : 'elevation';
  if (kind === 'imagery') {
    const k = Math.min(1, MAX_PICTURE / Math.max(W, H));
    const w = Math.round(W * k);
    const h = Math.round(H * k);
    const rgb = (await img.readRGB({ width: w, height: h, interleave: true, enableAlpha: true })) as unknown as ArrayLike<number> & { length: number };
    const ch = rgb.length / (w * h);
    const px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      px[i * 4] = rgb[i * ch];
      px[i * 4 + 1] = rgb[i * ch + 1];
      px[i * 4 + 2] = rgb[i * ch + 2];
      px[i * 4 + 3] = ch === 4 ? rgb[i * ch + 3] : 255;
    }
    return { kind, picture: await toBlob(px, w, h, ch === 4 ? 'image/png' : 'image/jpeg'), bounds, width: w, height: h, placement };
  }
  // Elevation: one band of heights.
  const k = Math.min(1, MAX_GRID / Math.max(W, H));
  const w = Math.max(2, Math.round(W * k));
  const h = Math.max(2, Math.round(H * k));
  const r = (await img.readRasters({ width: w, height: h, samples: [0], interleave: true, resampleMethod: 'bilinear' })) as unknown as ArrayLike<number>;
  const nodata = img.getGDALNoData();
  const data = new Float32Array(w * h);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < w * h; i++) {
    const v = Number(r[i]);
    const bad = !Number.isFinite(v) || (nodata !== null && Math.abs(v - nodata) < 1e-6) || v < -1000;
    data[i] = bad ? NaN : v;
    if (!bad) {
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  if (!Number.isFinite(min)) throw new Error('The elevation file has no heights in it (everything is "no data").');
  const cell = bounds ? (bounds.maxX - bounds.minX) / w : 1;
  return { kind, picture: await hillshade(data, w, h, cell), grid: { data, width: w, height: h }, bounds, width: w, height: h, elevation: { min, max }, placement };
}

async function importPicture(file: File, files: File[], crs: SiteCrsDef): Promise<RasterResult> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_PICTURE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const picture = await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
  let bounds: Bounds | null = null;
  let placement = 'A picture has no position: add its world file, or type the corners below.';
  const wf = files.find((f) => /\.(jgw|pgw|wld|jpgw|pngw|tfw)$/i.test(f.name));
  if (wf) {
    const n = (await wf.text())
      .split(/\s+/)
      .filter(Boolean)
      .map(Number);
    if (n.length >= 6 && n.every(Number.isFinite)) {
      const [A, , , E, C, F] = n;
      // World file: centre of the top-left pixel and pixel size, in the site's UTM zone.
      const x0 = C - A / 2;
      const y0 = F - E / 2;
      const x1 = x0 + A * bmp.width;
      const y1 = y0 + E * bmp.height;
      bounds = boundsFrom([[x0, y0], [x1, y1]], (e, nn) => utmToSite(crs, e, nn));
      placement = `Placed from ${wf.name} (taken as UTM ${crs.zone}${crs.hemisphere}).`;
    }
  }
  return { kind: 'imagery', picture, bounds, width: w, height: h, placement };
}

function toBlob(px: Uint8ClampedArray, w: number, h: number, type: string) {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c.convertToBlob({ type, quality: 0.86 });
}

/** Grey hillshade (sun from the north-west, 45° up); transparent where there is no data. */
export function hillshade(data: Float32Array, w: number, h: number, cell: number) {
  const px = new Uint8ClampedArray(w * h * 4);
  const az = (315 * Math.PI) / 180;
  const alt = (45 * Math.PI) / 180;
  const at = (x: number, y: number) => {
    const v = data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    return Number.isNaN(v) ? data[y * w + x] : v;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (Number.isNaN(data[i])) continue;
      const dzdx = (at(x + 1, y) - at(x - 1, y)) / (2 * cell);
      const dzdy = (at(x, y + 1) - at(x, y - 1)) / (2 * cell);
      const slope = Math.atan(Math.hypot(dzdx, dzdy));
      const aspect = Math.atan2(dzdy, -dzdx);
      const v = Math.max(0, Math.cos(alt) * Math.cos(slope) + Math.sin(alt) * Math.sin(slope) * Math.cos(az - aspect));
      const g = Math.round(v * 255);
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g;
      px[i * 4 + 3] = 255;
    }
  return toBlob(px, w, h, 'image/png');
}

/** Heights grid as stored (little-endian Float32, row by row). */
export const gridBlob = (g: Float32Array) => new Blob([g.buffer as ArrayBuffer], { type: 'application/octet-stream' });

/**
 * Cut and fill between two elevation surveys over the area they share:
 * volumes in m³ and a picture of the change (red = removed, blue = added).
 */
export async function cutFill(
  a: { grid: Float32Array; width: number; height: number; bounds: Bounds },
  b: { grid: Float32Array; width: number; height: number; bounds: Bounds },
  size = 512,
) {
  const minX = Math.max(a.bounds.minX, b.bounds.minX);
  const maxX = Math.min(a.bounds.maxX, b.bounds.maxX);
  const minZ = Math.max(a.bounds.minZ, b.bounds.minZ);
  const maxZ = Math.min(a.bounds.maxZ, b.bounds.maxZ);
  if (maxX <= minX || maxZ <= minZ) return null;
  const k = size / Math.max(maxX - minX, maxZ - minZ);
  const w = Math.max(2, Math.round((maxX - minX) * k));
  const h = Math.max(2, Math.round((maxZ - minZ) * k));
  const cellArea = ((maxX - minX) / w) * ((maxZ - minZ) / h);
  const sample = (s: typeof a, x: number, z: number) => {
    const u = ((x - s.bounds.minX) / (s.bounds.maxX - s.bounds.minX)) * (s.width - 1);
    const v = ((z - s.bounds.minZ) / (s.bounds.maxZ - s.bounds.minZ)) * (s.height - 1);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const g = (ii: number, jj: number) => s.grid[Math.min(s.height - 1, jj) * s.width + Math.min(s.width - 1, ii)];
    return (g(i, j) * (1 - fu) + g(i + 1, j) * fu) * (1 - fv) + (g(i, j + 1) * (1 - fu) + g(i + 1, j + 1) * fu) * fv;
  };
  let cut = 0;
  let fill = 0;
  let cells = 0;
  const diffs = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = minX + ((x + 0.5) / w) * (maxX - minX);
      const sz = minZ + ((y + 0.5) / h) * (maxZ - minZ);
      const d = sample(b, sx, sz) - sample(a, sx, sz);
      diffs[y * w + x] = d;
      if (Number.isNaN(d)) continue;
      cells++;
      if (d < 0) cut += -d * cellArea;
      else fill += d * cellArea;
    }
  let lim = 0;
  for (const d of diffs) if (!Number.isNaN(d)) lim = Math.max(lim, Math.abs(d));
  lim = Math.max(0.5, lim);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const d = diffs[i];
    if (Number.isNaN(d) || Math.abs(d) < 0.15) continue;
    const t = Math.min(1, Math.abs(d) / lim);
    if (d < 0) [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]] = [255, 80 - 40 * t, 58 - 30 * t];
    else [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]] = [51, 160 + 50 * (1 - t), 255];
    px[i * 4 + 3] = Math.round(90 + 150 * t);
  }
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(new ImageData(px, w, h), 0, 0);
  const picture = await c.convertToBlob({ type: 'image/png' });
  return { cut, fill, net: fill - cut, area: cells * cellArea, maxChange: lim, picture, bounds: { minX, maxX, minZ, maxZ } };
}
