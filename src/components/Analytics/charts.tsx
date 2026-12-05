import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { GROUPS, GROUP_COLOR, TYPE_BY_ID, type ViolationEvent, type ViolationGroup } from '../../data/violationAnalytics';
import { CCTV } from '../../data/cctvConfig';
import { ROAD_CENTER, COAL_ROAD_CENTER, CHECKPOINTS, JETTY, LAYOUT } from '../../data/siteLayout';
import { PIT } from '../../scene/terrain/heightfield';
import { site } from '../../scene/terrain/siteData';

/* Shared chart primitives. Dark surface; text uses text inks, never series colour. */

export const INK = { primary: '#e2e8ee', secondary: '#8a9aab', grid: '#1f2a36', axis: '#3a4b5c', surface: '#0e141c' };
export const STATUS = { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' };

// ───────────────────────── tooltip ─────────────────────────

export interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}

export function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const show = (e: { clientX: number; clientY: number }, content: ReactNode) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, content });
  };
  const hide = () => setTip(null);
  const layer = tip && (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 min-w-[140px] rounded-lg border border-ink-600 bg-ink-900/97 px-2.5 py-2 text-[11px] text-ink-100 shadow-xl"
      style={{ left: tip.x + 14, top: tip.y + 12, transform: tip.x > (ref.current?.clientWidth ?? 0) - 200 ? 'translateX(calc(-100% - 28px))' : undefined }}
    >
      {tip.content}
    </div>
  );
  return { ref, show, hide, layer };
}

/** Tracks an element's width so SVG text renders at true pixel size (no viewBox scaling). */
export function useWidth(ref: React.RefObject<HTMLElement | null>, fallback: number) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(200, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function Swatch({ color }: { color: string }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />;
}

export function GroupLegend({ active, onToggle }: { active: Set<ViolationGroup>; onToggle?: (g: ViolationGroup) => void }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {GROUPS.map((g) => (
        <button
          key={g.id}
          type="button"
          onClick={() => onToggle?.(g.id)}
          aria-pressed={active.has(g.id)}
          className={`flex items-center gap-1.5 text-[11px] ${active.has(g.id) ? 'text-ink-200' : 'text-ink-500 line-through'}`}
        >
          <Swatch color={active.has(g.id) ? g.color : '#3a4b5c'} />
          {g.label}
        </button>
      ))}
    </div>
  );
}

/** Integer tick step (1/2/5 × 10^n) giving ~4 gridlines, and the axis max it implies. */
const niceAxis = (max: number) => {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * p).find((v) => v >= raw)!,
  );
  return { step, max: step * Math.ceil(Math.max(1, max) / step) };
};

// ───────────────────────── stacked trend ─────────────────────────

export interface Bucket {
  /** Axis label; empty string = unlabelled tick. */
  label: string;
  sub?: string;
  values: Record<ViolationGroup, number>;
}

export function StackedTrend({ buckets, groups, height = 210 }: { buckets: Bucket[]; groups: ViolationGroup[]; height?: number }) {
  const { ref, show, hide, layer } = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const W = useWidth(ref, 760);
  const H = height;
  const pad = { l: 34, r: 12, t: 8, b: 22 };
  const totals = buckets.map((b) => groups.reduce((a, g) => a + b.values[g], 0));
  const axis = niceAxis(Math.max(...totals));
  const yMax = axis.max;
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const bw = iw / buckets.length;
  const barW = Math.max(3, Math.min(26, bw * 0.62));
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  const ticks = Array.from({ length: yMax / axis.step + 1 }, (_, k) => k * axis.step);
  const labelled = buckets.filter((b) => b.label).length;
  const labelEvery = Math.max(1, Math.ceil(labelled / Math.max(4, Math.floor(iw / 64))));
  let li = -1;

  return (
    <div ref={ref} className="relative" onMouseLeave={() => (hide(), setHover(null))}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Detections over time, stacked by category">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={INK.grid} />
            <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="9.5" fill={INK.secondary} className="tabular">
              {Math.round(t)}
            </text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const cx = pad.l + bw * i + bw / 2;
          let acc = 0;
          const segs = groups.filter((g) => b.values[g] > 0);
          return (
            <g key={i} opacity={hover === null || hover === i ? 1 : 0.45}>
              {segs.map((g, k) => {
                const v = b.values[g];
                const y0 = y(acc);
                const y1 = y(acc + v);
                acc += v;
                const top = k === segs.length - 1;
                const h = Math.max(0, y0 - y1 - (k > 0 ? 2 : 0)); // 2px surface gap between segments
                const r = top ? Math.min(4, barW / 2, h) : 0;
                return (
                  <path
                    key={g}
                    d={`M${cx - barW / 2},${y0 - (k > 0 ? 2 : 0)} V${y0 - (k > 0 ? 2 : 0) - h + r} Q${cx - barW / 2},${y0 - (k > 0 ? 2 : 0) - h} ${cx - barW / 2 + r},${y0 - (k > 0 ? 2 : 0) - h} H${cx + barW / 2 - r} Q${cx + barW / 2},${y0 - (k > 0 ? 2 : 0) - h} ${cx + barW / 2},${y0 - (k > 0 ? 2 : 0) - h + r} V${y0 - (k > 0 ? 2 : 0)} Z`}
                    fill={GROUP_COLOR[g]}
                  />
                );
              })}
              {b.label && ++li % labelEvery === 0 && (
                <text x={cx} y={H - 6} textAnchor="middle" fontSize="9.5" fill={INK.secondary}>
                  {b.label}
                </text>
              )}
              {/* Hit target wider than the mark */}
              <rect
                x={pad.l + bw * i}
                y={pad.t}
                width={bw}
                height={ih}
                fill="transparent"
                onMouseMove={(e) => {
                  setHover(i);
                  show(
                    e,
                    <div>
                      <div className="mb-1 font-medium">
                        {b.sub ?? b.label} · <span className="font-mono">{totals[i]}</span> detections
                      </div>
                      {groups.map((g) => (
                        <div key={g} className="flex items-center gap-1.5 text-ink-300">
                          <Swatch color={GROUP_COLOR[g]} />
                          <span className="flex-1">{GROUPS.find((x) => x.id === g)!.label}</span>
                          <span className="font-mono text-ink-100">{b.values[g]}</span>
                        </div>
                      ))}
                    </div>,
                  );
                }}
              />
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke={INK.axis} />
      </svg>
      {layer}
    </div>
  );
}

// ───────────────────────── ranked bars ─────────────────────────

export interface RankRow {
  id: string;
  label: string;
  group: ViolationGroup;
  count: number;
  prev: number;
}

export function RankedBars({ rows, onPick, picked }: { rows: RankRow[]; onPick?: (id: string) => void; picked?: string | null }) {
  const { ref, show, hide, layer } = useTip();
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div ref={ref} className="relative" onMouseLeave={hide}>
      <ul className="flex flex-col gap-1">
        {rows.map((r) => {
          const delta = r.prev ? (r.count - r.prev) / r.prev : r.count ? 1 : 0;
          const up = delta > 0.05;
          const down = delta < -0.05;
          return (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onPick?.(r.id)}
                onMouseMove={(e) =>
                  show(
                    e,
                    <div>
                      <div className="font-medium">{r.label}</div>
                      <div className="mt-0.5 text-ink-300">
                        This period <span className="font-mono text-ink-100">{r.count}</span> · previous <span className="font-mono text-ink-100">{r.prev}</span>
                      </div>
                    </div>,
                  )
                }
                className={`grid w-full grid-cols-[132px_1fr_40px_52px] items-center gap-2 rounded-md px-1.5 py-[3px] text-left hover:bg-ink-800 ${picked === r.id ? 'bg-ink-800 ring-1 ring-ink-600' : ''}`}
              >
                <span className="truncate text-[11.5px] text-ink-200">{r.label}</span>
                <span className="relative h-3">
                  <span
                    className="absolute inset-y-0 left-0 rounded-r-[4px]"
                    style={{ width: `${(r.count / max) * 100}%`, background: GROUP_COLOR[r.group], minWidth: r.count ? 3 : 0 }}
                  />
                </span>
                <span className="text-right font-mono text-[11.5px] tabular text-ink-100">{r.count}</span>
                <span
                  className="flex items-center justify-end gap-0.5 font-mono text-[10.5px] tabular"
                  style={{ color: up ? STATUS.critical : down ? STATUS.good : INK.secondary }}
                  aria-label={up ? 'increased' : down ? 'decreased' : 'flat'}
                >
                  {up ? '▲' : down ? '▼' : '–'} {Math.abs(Math.round(delta * 100))}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {layer}
    </div>
  );
}

// ───────────────────────── sequential ramp ─────────────────────────

/** One-hue sequential ramp for the dark surface: near-zero recedes into the surface. */
function ramp(stops: string[], t: number) {
  const c = stops.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  const x = Math.min(0.9999, Math.max(0, t)) * (c.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  return `rgb(${c[i].map((v, k) => Math.round(v + (c[i + 1][k] - v) * f)).join(',')})`;
}
export const BLUE_RAMP = ['#132131', '#0f4a96', '#1b64be', '#338ced', '#84b9f3', '#cce3fd'];
const ORANGE_RGB = [231, 102, 36];

export function RampLegend({ stops, lo, hi }: { stops: string[]; lo: string; hi: string }) {
  return (
    <div className="flex items-center gap-2 text-[10px] text-ink-400">
      <span>{lo}</span>
      <span className="h-2 w-24 rounded-sm" style={{ background: `linear-gradient(90deg, ${stops.join(',')})` }} />
      <span>{hi}</span>
    </div>
  );
}

// ───────────────────────── hour × weekday heatmap ─────────────────────────

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function HourHeatmap({ events }: { events: ViolationEvent[] }) {
  const { ref, show, hide, layer } = useTip();
  const grid = useMemo(() => {
    const g = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const e of events) {
      const d = new Date(e.ts + 8 * 3_600_000);
      g[(d.getUTCDay() + 6) % 7][d.getUTCHours()]++;
    }
    return g;
  }, [events]);
  const max = Math.max(1, ...grid.flat());
  let peak = { d: 0, h: 0, v: 0 };
  grid.forEach((row, d) => row.forEach((v, h) => v > peak.v && (peak = { d, h, v })));

  return (
    <div ref={ref} className="relative" onMouseLeave={hide}>
      <div className="grid grid-cols-[30px_repeat(24,minmax(0,1fr))] gap-[2px]">
        {grid.map((row, d) => (
          <div key={d} className="contents">
            <span className="pr-1 text-right text-[10px] leading-[30px] text-ink-400">{DOW[d]}</span>
            {row.map((v, h) => (
              <span
                key={h}
                className="h-[30px] rounded-[2px]"
                style={{ background: ramp(BLUE_RAMP, v / max), outline: peak.d === d && peak.h === h ? `1.5px solid ${INK.primary}` : undefined }}
                onMouseMove={(e) =>
                  show(
                    e,
                    <div>
                      <div className="font-medium">
                        {DOW[d]} {String(h).padStart(2, '0')}:00–{String(h + 1).padStart(2, '0')}:00 WITA
                      </div>
                      <div className="text-ink-300">
                        <span className="font-mono text-ink-100">{v}</span> detections
                      </div>
                    </div>,
                  )
                }
              />
            ))}
          </div>
        ))}
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="text-center text-[9px] text-ink-500">
            {h % 3 === 0 ? String(h).padStart(2, '0') : ''}
          </span>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[10.5px] text-ink-300">
          Peak:{' '}
          <span className="text-ink-100">
            {DOW[peak.d]} {String(peak.h).padStart(2, '0')}:00
          </span>{' '}
          ({peak.v}). Shift changes at 06:00 and 18:00.
        </span>
        <RampLegend stops={BLUE_RAMP} lo="0" hi={String(max)} />
      </div>
      {layer}
    </div>
  );
}

// ───────────────────────── spatial heatmap on the site plan ─────────────────────────

// The operating corridor, pit → jetty (scene metres). It runs ~15.5 km north →
// south, so the plan is drawn rotated a quarter turn: north at the left, east
// at the top, over a dimmed copy of the satellite image.
const minX = -1550;
const maxX = 3400;
const minZ = -1150;
const maxZ = 14400;
const CELL = 30;
const GX = Math.ceil((maxX - minX) / CELL);
const GZ = Math.ceil((maxZ - minZ) / CELL);
const HOVER_M = 120;

export function SiteHeatmap({ events, height = 300 }: { events: ViolationEvent[]; height?: number }) {
  // Height follows the corridor's aspect ratio so the plan fills the card width.
  const canvas = useRef<HTMLCanvasElement>(null);
  const { ref, show, hide, layer } = useTip();
  const [size, setSize] = useState({ w: 600, h: height });

  const density = useMemo(() => {
    const g = new Float32Array(GX * GZ);
    const R = 4; // kernel radius in cells (~120 m)
    for (const e of events) {
      const cx = Math.floor((e.x - minX) / CELL);
      const cz = Math.floor((e.z - minZ) / CELL);
      for (let dz = -R; dz <= R; dz++)
        for (let dx = -R; dx <= R; dx++) {
          const x = cx + dx;
          const z = cz + dz;
          if (x < 0 || z < 0 || x >= GX || z >= GZ) continue;
          g[z * GX + x] += Math.exp(-(dx * dx + dz * dz) / 4.5);
        }
    }
    let max = 0;
    for (const v of g) max = Math.max(max, v);
    return { g, max: max || 1 };
  }, [events]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setSize({ w, h: Math.max(height, Math.round((w * (maxX - minX)) / (maxZ - minZ))) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, height]);

  // Fit the rotated corridor into the box: screen u ← z (south to the right), v ← −x (east up).
  const scale = Math.min(size.w / (maxZ - minZ), size.h / (maxX - minX));
  const ox = (size.w - (maxZ - minZ) * scale) / 2;
  const oy = (size.h - (maxX - minX) * scale) / 2;
  const su = (z: number) => ox + (z - minZ) * scale;
  const sv = (x: number) => oy + (maxX - x) * scale;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext('2d')!;
    /** Draw `img` whose pixel (i, j) sits at scene (x0 + i·mx, z0 + j·mz) in the rotated plan. */
    const drawScene = (img: CanvasImageSource, x0: number, z0: number, mx: number, mz: number) => {
      g.setTransform(0, -scale * mx * dpr, scale * mz * dpr, 0, (ox + (z0 - minZ) * scale) * dpr, (oy + (maxX - x0) * scale) * dpr);
      g.drawImage(img, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    // Base plan: the imagery, dimmed.
    g.save();
    g.beginPath();
    g.rect(ox, oy, (maxZ - minZ) * scale, (maxX - minX) * scale);
    g.clip();
    const s = site();
    g.imageSmoothingEnabled = true;
    drawScene(
      s.imagery,
      s.bounds.minX,
      s.bounds.minZ,
      (s.bounds.maxX - s.bounds.minX) / s.imagery.naturalWidth,
      (s.bounds.maxZ - s.bounds.minZ) / s.imagery.naturalHeight,
    );
    g.fillStyle = 'rgba(10, 16, 24, 0.62)';
    g.fillRect(ox, oy, (maxZ - minZ) * scale, (maxX - minX) * scale);
    g.restore();

    const line = (pts: { x: number; z: number }[], close = false) => {
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(su(p.z), sv(p.x)) : g.moveTo(su(p.z), sv(p.x))));
      if (close) g.closePath();
    };
    g.strokeStyle = '#4b5d70';
    g.lineWidth = 1;
    line(PIT.poly, true);
    g.stroke();
    g.strokeStyle = '#6b7f93';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.lineWidth = 2;
    line(ROAD_CENTER);
    g.stroke();
    g.lineWidth = 1.5;
    line(COAL_ROAD_CENTER);
    g.stroke();
    line([JETTY.start, JETTY.toScene(12, 0)]);
    g.stroke();

    // Density: single-hue (orange) sequential, alpha encodes magnitude. Rendered at grid
    // resolution, then upscaled with smoothing so it reads as a continuous surface.
    const { g: d, max } = density;
    const off = document.createElement('canvas');
    off.width = GX;
    off.height = GZ;
    const oc = off.getContext('2d')!;
    const img = oc.createImageData(GX, GZ);
    for (let i = 0; i < GX * GZ; i++) {
      const v = d[i] / max;
      if (v < 0.04) continue;
      img.data.set([ORANGE_RGB[0], ORANGE_RGB[1], ORANGE_RGB[2], Math.round((0.18 + v * 0.8) * 255)], i * 4);
    }
    oc.putImageData(img, 0, 0);
    g.imageSmoothingQuality = 'high';
    drawScene(off, minX, minZ, CELL, CELL);

    // Cameras + labels
    for (const cam of CCTV) {
      g.fillStyle = '#33d1ff';
      g.beginPath();
      g.arc(su(cam.base.z), sv(cam.base.x), 2.5, 0, Math.PI * 2);
      g.fill();
    }
    g.font = '600 10px Inter, system-ui, sans-serif';
    g.fillStyle = INK.primary;
    const label = (t: string, p: { x: number; z: number }, dx = 0, dy = 0) => g.fillText(t, su(p.z) + dx, sv(p.x) + dy);
    label('OPEN PIT', { x: 1800, z: -400 }, -22, 0);
    label('CPP', LAYOUT.plantOrigin, -8, -14);
    for (const cp of CHECKPOINTS) label(cp.name.toUpperCase(), cp.pos, -24, -10);
    label('NORTH SP', LAYOUT.northStockpile, -22, -12);
    label('BUNATI PORT', LAYOUT.portStockA, -60, -16);
    g.fillStyle = INK.secondary;
    label('HAULING ROAD CHR-1', { x: 2600, z: 5000 }, 0, -6);
    label('JAVA SEA', { x: 3100, z: 14000 }, -30, 0);
  }, [density, size, scale]);

  const onMove = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const wz = (e.clientX - r.left - ox) / scale + minZ;
    const wx = maxX - (e.clientY - r.top - oy) / scale;
    const near = events.filter((ev) => Math.hypot(ev.x - wx, ev.z - wz) < HOVER_M);
    if (!near.length) return hide();
    const byType = new Map<string, number>();
    for (const ev of near) byType.set(ev.type, (byType.get(ev.type) ?? 0) + 1);
    const top = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    show(
      e,
      <div>
        <div className="font-medium">
          <span className="font-mono">{near.length}</span> detections within {HOVER_M} m
        </div>
        {top.map(([t, n]) => (
          <div key={t} className="flex items-center gap-1.5 text-ink-300">
            <Swatch color={GROUP_COLOR[TYPE_BY_ID[t as keyof typeof TYPE_BY_ID].group]} />
            <span className="flex-1">{TYPE_BY_ID[t as keyof typeof TYPE_BY_ID].short}</span>
            <span className="font-mono text-ink-100">{n}</span>
          </div>
        ))}
      </div>,
    );
  };

  return (
    <div ref={ref} className="relative" style={{ height: size.h }} onMouseMove={onMove} onMouseLeave={hide}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" role="img" aria-label="Site plan heatmap of violation locations" />
      {layer}
    </div>
  );
}

export const ORANGE_RAMP_CSS = ['rgba(231,102,36,0.12)', 'rgba(231,102,36,0.97)'];
