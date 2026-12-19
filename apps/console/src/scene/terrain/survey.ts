/**
 * The ground survey chosen in the Studio (Site › Imagery and surveys), used as
 * the terrain heights wherever it has data. Loaded once at start-up, after the
 * online elevation and before any scene module samples the ground; inside its
 * area it replaces the online heights and the modelled pit, and it fades into
 * them over FADE metres at its edges and around holes with no data.
 *
 * A survey whose heights sit far from the online ones along its edge (a mine
 * datum such as sea level + 1000 m) is shifted onto them, and Vision says so.
 */
import type { AssetDef, PackageDef } from '@platform/contracts';
import { WORKSPACE } from '../../twin/workspace';

const FADE = 40; // m

export interface Survey {
  id: string;
  label: string;
  /** The heights file this survey was built from (a new upload gets a new key). */
  key: string;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  width: number;
  height: number;
  /** Metres, row by row from the north-west; NaN where there is no data. */
  heights: Float32Array;
  /** 0–1 per cell: how much the survey decides the ground there. */
  weight: Float32Array;
  /** Added to the survey's heights to put them on the online datum (0 unless it was far off). */
  offset: number;
}

let current: Survey | null = null;
/** The heights file start-up tried to use (null: none was published). */
let tried: string | null = null;
/** The survey shaping the ground, if any. */
export const survey = () => current;

/** The elevation layer of the newest published version in this browser, if it has heights. */
async function publishedSurvey(): Promise<{ asset: AssetDef; grid: Float32Array } | null> {
  const { BrowserAssetStore, BrowserRegistryStorage } = await import('@platform/runtime');
  const stored = new BrowserRegistryStorage(WORKSPACE).load();
  const def: PackageDef | undefined = stored?.versions.at(-1)?.definition;
  const id = def?.site?.layers?.elevation;
  const asset = id ? def?.site?.assets.find((a) => a.id === id) : undefined;
  const g = asset?.kind === 'elevation' ? asset.raster?.grid : undefined;
  tried = g?.key ?? null;
  if (!asset || !g) return null;
  const blob = await new BrowserAssetStore(WORKSPACE).get(g.key);
  if (!blob) return null;
  const grid = new Float32Array(await blob.arrayBuffer());
  return grid.length === g.width * g.height ? { asset, grid } : null;
}

/**
 * Distance (in cells) from each cell to the nearest cell without data or the
 * edge of the grid: a two-pass chamfer transform.
 */
export function distanceToEdge(h: Float32Array, w: number, ht: number) {
  const d = new Float32Array(w * ht);
  const D = Math.SQRT2;
  for (let j = 0; j < ht; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      if (Number.isNaN(h[k])) {
        d[k] = 0;
        continue;
      }
      let v = Math.min(i + 1, j + 1);
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) v = Math.min(v, d[k - w] + 1);
      if (i > 0 && j > 0) v = Math.min(v, d[k - w - 1] + D);
      if (i < w - 1 && j > 0) v = Math.min(v, d[k - w + 1] + D);
      d[k] = v;
    }
  for (let j = ht - 1; j >= 0; j--)
    for (let i = w - 1; i >= 0; i--) {
      const k = j * w + i;
      if (d[k] === 0) continue;
      let v = Math.min(d[k], w - i, ht - j);
      if (i < w - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < ht - 1) v = Math.min(v, d[k + w] + 1);
      if (i < w - 1 && j < ht - 1) v = Math.min(v, d[k + w + 1] + D);
      if (i > 0 && j < ht - 1) v = Math.min(v, d[k + w - 1] + D);
      d[k] = v;
    }
  return d;
}

/** Build a survey from its grid: fade weights and the datum check against `online` (m above sea level). */
export function makeSurvey(asset: Pick<AssetDef, 'id' | 'label'> & { raster: { bounds: Survey['bounds'] } }, key: string, heights: Float32Array, width: number, height: number, online: (x: number, z: number) => number): Survey {
  const b = asset.raster.bounds;
  const cell = Math.min((b.maxX - b.minX) / Math.max(1, width - 1), (b.maxZ - b.minZ) / Math.max(1, height - 1));
  const dist = distanceToEdge(heights, width, height);
  const fade = Math.max(1, FADE / cell);
  const weight = new Float32Array(width * height);
  for (let k = 0; k < weight.length; k++) {
    const t = Math.min(1, Math.max(0, (dist[k] - 0.5) / fade));
    weight[k] = t * t * (3 - 2 * t);
  }
  // Datum: the survey's edge band against the online heights there (undisturbed ground, most likely).
  const diffs: number[] = [];
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const k = j * width + i;
      if (Number.isNaN(heights[k]) || dist[k] > fade * 1.5) continue;
      if ((i * 7 + j * 13) % 3) continue; // a sample is plenty
      const x = b.minX + (i / Math.max(1, width - 1)) * (b.maxX - b.minX);
      const z = b.minZ + (j / Math.max(1, height - 1)) * (b.maxZ - b.minZ);
      diffs.push(online(x, z) - heights[k]);
    }
  diffs.sort((p, q) => p - q);
  const median = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 0;
  const offset = Math.abs(median) > 50 ? Math.round(median * 10) / 10 : 0;
  return { id: asset.id, label: asset.label, key, bounds: b, width, height, heights, weight, offset };
}

/** Load the published survey (call after the online elevation, before the scene). Never throws. */
export async function loadSurvey(online: (x: number, z: number) => number) {
  try {
    const got = await publishedSurvey();
    if (!got) return null;
    const { asset, grid } = got;
    const g = asset.raster!.grid!;
    current = makeSurvey(asset as AssetDef & { raster: { bounds: Survey['bounds'] } }, g.key, grid, g.width, g.height, online);
    if (current.offset) console.info(`Ground survey ${asset.label}: heights shifted ${current.offset > 0 ? '+' : ''}${current.offset} m onto sea level (it looks like a local datum).`);
    return current;
  } catch (e) {
    console.warn('The ground survey did not load; using the online elevation.', e);
    return null;
  }
}

/**
 * The survey at a scene point: its height (m above sea level) and how much it
 * decides the ground there (0 outside it or where it has no data).
 */
export function surveyAt(s: Survey, x: number, z: number, out: { h: number; w: number }) {
  const b = s.bounds;
  out.w = 0;
  out.h = 0;
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return out;
  const fx = ((x - b.minX) / (b.maxX - b.minX)) * (s.width - 1);
  const fz = ((z - b.minZ) / (b.maxZ - b.minZ)) * (s.height - 1);
  const i = Math.min(s.width - 2, Math.floor(fx));
  const j = Math.min(s.height - 2, Math.floor(fz));
  if (i < 0 || j < 0) return out;
  const u = fx - i;
  const v = fz - j;
  const k = j * s.width + i;
  const idx = [k, k + 1, k + s.width, k + s.width + 1];
  const wts = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
  let h = 0;
  let w = 0;
  let sum = 0;
  for (let q = 0; q < 4; q++) {
    const hv = s.heights[idx[q]];
    if (Number.isNaN(hv)) continue;
    h += wts[q] * hv;
    w += wts[q] * s.weight[idx[q]];
    sum += wts[q];
  }
  if (sum < 1e-6) return out;
  out.h = h / sum + s.offset;
  out.w = w; // holes pull the weight down with them
  return out;
}

let notice: HTMLElement | null = null;
/**
 * The published survey changed while Vision is open. The ground, roads and
 * pads were built from the old heights, so it takes a reload: offer one.
 */
export function surveyChanged(key: string | null) {
  if (key === tried) {
    notice?.remove();
    notice = null;
    return;
  }
  if (notice) return;
  notice = document.createElement('div');
  notice.setAttribute('role', 'status');
  notice.className = 'fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-amber/50 bg-ink-900/95 px-3.5 py-2 text-[12.5px] text-ink-100 shadow-lg';
  const text = document.createElement('span');
  text.textContent = key ? 'A new ground survey was published. Reload to reshape the ground with it.' : 'The ground survey was taken off. Reload to go back to the online elevation.';
  const btn = document.createElement('button');
  btn.className = 'rounded-md bg-amber px-2.5 py-1 text-[12px] font-semibold text-ink-950 hover:bg-amber/90';
  btn.textContent = 'Reload';
  btn.onclick = () => location.reload();
  notice.append(text, btn);
  document.body.append(notice);
}
