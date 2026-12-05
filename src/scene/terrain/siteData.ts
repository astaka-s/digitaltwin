/**
 * Real-site rasters built by scripts/build-site.py (public/site/): elevation,
 * satellite imagery and a vegetation-density mask, all on the scene's local
 * metre grid. Loaded once, before any scene module is imported, so layout and
 * terrain code can sample them synchronously.
 */

export interface SiteRasters {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  demW: number;
  demH: number;
  cell: number;
  /** Metres above sea level, rows north → south. */
  dem: Float32Array;
  /** 0–255 vegetation density, same grid as the DEM. */
  veg: Uint8Array;
  imagery: HTMLImageElement;
  imageryUrl: string;
  attribution: string;
}

let data: SiteRasters | null = null;

export function site(): SiteRasters {
  if (!data) throw new Error('Site rasters not loaded: call loadSite() first');
  return data;
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

export async function loadSite(onProgress?: (p: number) => void): Promise<SiteRasters> {
  if (data) return data;
  const base = `${import.meta.env.BASE_URL}site/`;
  const meta = await (await fetch(`${base}site.json`)).json();
  let done = 0;
  const tick = <T>(p: Promise<T>) => p.then((v) => (onProgress?.(++done / 3), v));
  const [demBuf, vegImg, imagery] = await Promise.all([
    tick(fetch(`${base}dem.bin`).then((r) => r.arrayBuffer())),
    tick(loadImage(`${base}veg.png`)),
    tick(loadImage(`${base}imagery.jpg`)),
  ]);
  const { w, h, scale, cell } = meta.dem;
  const raw = new Int16Array(demBuf);
  const dem = new Float32Array(w * h);
  for (let i = 0; i < dem.length; i++) dem[i] = raw[i] * scale;

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(vegImg, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const veg = new Uint8Array(w * h);
  for (let i = 0; i < veg.length; i++) veg[i] = px[i * 4];

  data = { bounds: meta.bounds, demW: w, demH: h, cell, dem, veg, imagery, imageryUrl: `${base}imagery.jpg`, attribution: meta.attribution };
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

let meanRgb: [number, number, number] | null = null;
/** Mean sRGB colour (0–1) of the imagery: the tone of the ground beyond the survey edge. */
export function imageryMean(): [number, number, number] {
  if (meanRgb) return meanRgb;
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(site().imagery, 0, 0, 1, 1);
  const d = g.getImageData(0, 0, 1, 1).data;
  meanRgb = [d[0] / 255, d[1] / 255, d[2] / 255];
  return meanRgb;
}
