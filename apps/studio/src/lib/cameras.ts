import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CameraDef, PackageDef, VaEngineDef } from '@platform/contracts';
import { callBrowserMedia, type MediaRequest } from '@platform/runtime';
import { WORKSPACE } from '../state/studio';
import { VOCABULARY } from './industry';

export const camerasOf = (d: PackageDef): CameraDef[] => (d.cameras ??= []);
export const enginesOf = (d: PackageDef): VaEngineDef[] => (d.vaEngines ??= []);

/** Horizontal half-angle of a 16:9 picture with this vertical field of view, radians. */
export const halfHfov = (fovDeg: number) => Math.atan(Math.tan(((fovDeg / 2) * Math.PI) / 180) * (16 / 9));

/** A point at a compass bearing and distance from (x, z) in site coordinates (+z is south). */
export const bearingPoint = (x: number, z: number, headingRad: number, d: number) => ({ x: x + Math.sin(headingRad) * d, z: z - Math.cos(headingRad) * d });

/** Areas to file cameras under: the industry's, plus any a camera already uses. */
export function cameraAreas(d: PackageDef): { id: string; label: string }[] {
  const out = [...VOCABULARY.areas];
  for (const c of d.cameras ?? []) if (c.zone && !out.some((a) => a.id === c.zone)) out.push({ id: c.zone, label: c.zone.replace(/^\w/, (x) => x.toUpperCase()) });
  return out;
}

export const STREAM_KINDS = [
  { value: 'scene', label: 'Simulated (3D site)' },
  { value: 'webrtc', label: 'WebRTC (WHEP)' },
  { value: 'hls', label: 'HLS' },
  { value: 'mjpeg', label: 'MJPEG' },
  { value: 'snapshot', label: 'JPEG snapshots' },
  { value: 'rtsp', label: 'RTSP (needs on-site agent)' },
] as const;

/** A picture from Vision (camera view, detection still, site map). */
export function useConsoleImage(req: MediaRequest | null, refreshMs = 0) {
  const key = req ? JSON.stringify(req) : '';
  const [state, setState] = useState<{ image: string | null; error?: string; loading: boolean; key: string }>({ image: null, loading: !!req, key });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!refreshMs) return;
    const id = setInterval(() => !document.hidden && setN((x) => x + 1), refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);
  useEffect(() => {
    if (!req) return;
    let alive = true;
    setState((s) => ({ ...s, loading: true, key }));
    callBrowserMedia(WORKSPACE, req)
      .then((r) => alive && setState((s) => ({ image: r.image ?? (s.key === key ? s.image : null), error: r.error, loading: false, key })))
      .catch((e: Error) => alive && setState((s) => ({ ...s, error: e.message, loading: false })));
    return () => {
      alive = false;
    };
  }, [key, n]);
  return state;
}

// ───────────────────────── detection review ─────────────────────────

export interface Review {
  id: string;
  engine: string;
  camera: string;
  class: string;
  confidence: number;
  correct: boolean;
  at: number;
}

const REVIEW_KEY = `platform.reviews.${WORKSPACE}`;
let cache: Review[] | null = null;
const subs = new Set<() => void>();

function load(): Review[] {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(REVIEW_KEY) ?? '[]') as Review[];
  } catch {
    cache = [];
  }
  return cache;
}

window.addEventListener('storage', (e) => {
  if (e.key === REVIEW_KEY) {
    cache = null;
    subs.forEach((f) => f());
  }
});

/**
 * Reviewers' verdicts on detections. Kept in this browser in the demo (the
 * server runtime keeps them with the detections), at most the latest 2,000.
 */
export const reviews = {
  all: load,
  add(r: Review) {
    cache = [...load().filter((x) => x.id !== r.id), r].slice(-2000);
    localStorage.setItem(REVIEW_KEY, JSON.stringify(cache));
    subs.forEach((f) => f());
  },
  clear() {
    cache = [];
    localStorage.removeItem(REVIEW_KEY);
    subs.forEach((f) => f());
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};

export const useReviews = () => useSyncExternalStore(reviews.subscribe, reviews.all);

/**
 * A better threshold from reviewed detections: the lowest one that would have
 * kept at least `target` of what passes correct, without losing more than
 * `maxLoss` of the real detections. If no threshold gets there, the best
 * trade-off within that loss, or `separable: false` when confidence does not
 * tell right from wrong (then a mask or the camera itself is the fix).
 */
export function suggestThreshold(rs: Review[], current: number, target = 0.9, maxLoss = 0.2) {
  const above = rs.filter((r) => r.confidence >= current);
  if (above.length < 5) return null;
  const right = above.filter((r) => r.correct);
  const wrong = above.filter((r) => !r.correct);
  if (!wrong.length || right.length / above.length >= target) return null;
  const at = (t: number) => ({
    threshold: t,
    removesWrong: wrong.filter((r) => r.confidence < t).length,
    wrong: wrong.length,
    losesRight: right.filter((r) => r.confidence < t).length,
    right: right.length,
  });
  const candidates = [...new Set(wrong.map((r) => Math.round((r.confidence + 0.01) * 100) / 100))].filter((t) => t > current).sort((a, b) => a - b);
  let best: ReturnType<typeof at> | null = null;
  for (const t of candidates) {
    const s = at(t);
    if (s.losesRight > right.length * maxLoss) break;
    if (!best || s.removesWrong - s.losesRight > best.removesWrong - best.losesRight) best = s;
    const kept = s.right - s.losesRight + (s.wrong - s.removesWrong);
    if (kept && (s.right - s.losesRight) / kept >= target) return { ...s, separable: true, enough: true };
  }
  return best && best.removesWrong > 0 ? { ...best, separable: true, enough: false } : { ...at(current), separable: false, enough: false };
}
