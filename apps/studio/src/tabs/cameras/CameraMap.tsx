import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CameraDef } from '@platform/contracts';
import { bearingPoint, halfHfov, useConsoleImage } from '../../lib/cameras';

interface View {
  cx: number;
  cz: number;
  /** metres per pixel */
  m: number;
}

type Drag = { kind: 'pan'; x: number; y: number; view: View } | { kind: 'move'; id: string; dx: number; dz: number } | { kind: 'aim'; id: string };

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => ((((r * 180) / Math.PI) % 360) + 360) % 360;

/**
 * Top-down site map for placing cameras: the picture is rendered by the
 * running Vision from the 3D site, so it shows what is really there. Drag a
 * camera to move it, drag the handle at the end of its view to aim it and set
 * its range, drag the map to pan, scroll to zoom.
 */
export function CameraMap({
  cameras,
  selected,
  fitKey,
  onSelect,
  onChange,
  onAddAt,
  adding,
}: {
  cameras: CameraDef[];
  selected: string | null;
  /** Changing it refits the view to the cameras. */
  fitKey: string;
  onSelect: (id: string) => void;
  onChange: (id: string, patch: Partial<CameraDef>) => void;
  onAddAt?: (x: number, z: number) => void;
  adding?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [view, setView] = useState<View>({ cx: 2200, cz: 1600, m: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [live, setLive] = useState<Record<string, Partial<CameraDef>>>({});
  const cams = cameras.map((c) => ({ ...c, ...live[c.id] }));

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit to the cameras (and where they look) when the filter changes.
  useEffect(() => {
    if (!cameras.length) return;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const c of cameras) {
      const t = bearingPoint(c.x, c.z, rad(c.heading), Math.min(c.range, 250));
      for (const p of [c, t]) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
    }
    const pad = 60;
    const w = Math.max(300, maxX - minX + pad * 2);
    const h = Math.max(220, maxZ - minZ + pad * 2);
    setView({ cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, m: Math.max(w / size.w, h / size.h) });
  }, [fitKey, size.w > 0 && size.h > 0]);

  const W = size.w * view.m;
  const H = size.h * view.m;
  const minX = view.cx - W / 2;
  const minZ = view.cz - H / 2;

  // The picture under the map, requested for the settled view.
  const [req, setReq] = useState<{ minX: number; minZ: number; maxX: number; maxZ: number } | null>(null);
  useEffect(() => {
    if (drag) return;
    const t = setTimeout(() => setReq({ minX: Math.round(minX), minZ: Math.round(minZ), maxX: Math.round(minX + W), maxZ: Math.round(minZ + H) }), 350);
    return () => clearTimeout(t);
  }, [minX, minZ, W, H, !!drag]);
  const scale = Math.min(1, 1400 / size.w);
  const pic = useConsoleImage(req && { op: 'map', ...req, width: Math.round(size.w * scale), height: Math.round(size.h * scale) });
  const [shown, setShown] = useState<{ image: string; b: NonNullable<typeof req> } | null>(null);
  useEffect(() => {
    if (pic.image && req && !pic.loading) setShown({ image: pic.image, b: req });
  }, [pic.image, pic.loading]);

  const toSite = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: minX + (e.clientX - r.left) * view.m, z: minZ + (e.clientY - r.top) * view.m };
  };

  const onDown = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    box.current!.setPointerCapture(e.pointerId);
    setDrag(d);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.kind === 'pan') {
      setView({ ...drag.view, cx: drag.view.cx - (e.clientX - drag.x) * drag.view.m, cz: drag.view.cz - (e.clientY - drag.y) * drag.view.m });
      return;
    }
    const p = toSite(e);
    const c = cams.find((x) => x.id === drag.id)!;
    if (drag.kind === 'move') setLive({ [drag.id]: { x: Math.round((p.x - drag.dx) * 10) / 10, z: Math.round((p.z - drag.dz) * 10) / 10 } });
    else {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      setLive({ [drag.id]: { heading: Math.round(deg(Math.atan2(dx, -dz)) * 10) / 10, range: Math.max(10, Math.round(Math.hypot(dx, dz))) } });
    }
  };
  const onUp = () => {
    if (drag && drag.kind !== 'pan' && live[drag.id]) onChange(drag.id, live[drag.id]);
    setDrag(null);
    setLive({});
  };
  const onWheel = (e: React.WheelEvent) => {
    const p = toSite(e);
    const k = Math.exp(e.deltaY * 0.0015);
    const m = Math.min(20, Math.max(0.05, view.m * k));
    // Keep the point under the cursor where it is.
    setView({ m, cx: p.x + (view.cx - p.x) * (m / view.m), cz: p.z + (view.cz - p.z) * (m / view.m) });
  };

  const px = view.m; // one screen pixel in metres
  const wedges = useMemo(
    () =>
      cams.map((c) => {
        const a = halfHfov(c.fov);
        const h = rad(c.heading);
        const pts = [`${c.x},${c.z}`];
        for (let i = 0; i <= 16; i++) {
          const p = bearingPoint(c.x, c.z, h - a + (2 * a * i) / 16, c.range);
          pts.push(`${p.x},${p.z}`);
        }
        return { id: c.id, pts: pts.join(' '), tip: bearingPoint(c.x, c.z, h, c.range) };
      }),
    [JSON.stringify(cams)],
  );

  return (
    <div
      ref={box}
      className={`relative h-full min-h-[360px] w-full touch-none select-none overflow-hidden map-ground ${adding ? 'cursor-crosshair' : drag?.kind === 'pan' ? 'cursor-grabbing' : 'cursor-grab'}`}
      onPointerDown={(e) => {
        if (adding && onAddAt) {
          const p = toSite(e);
          return onAddAt(Math.round(p.x), Math.round(p.z));
        }
        onDown(e, { kind: 'pan', x: e.clientX, y: e.clientY, view });
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onWheel={onWheel}
      aria-label="Camera placement map"
    >
      <svg className="absolute inset-0 h-full w-full" viewBox={`${minX} ${minZ} ${W} ${H}`} preserveAspectRatio="none">
        {shown ? (
          <image href={shown.image} x={shown.b.minX} y={shown.b.minZ} width={shown.b.maxX - shown.b.minX} height={shown.b.maxZ - shown.b.minZ} preserveAspectRatio="none" />
        ) : (
          <Grid minX={minX} minZ={minZ} W={W} H={H} />
        )}
        {wedges.map((w) => {
          const sel = w.id === selected;
          return (
            <polygon
              key={w.id}
              points={w.pts}
              fill={sel ? 'color-mix(in srgb, var(--color-cctv) 24%, transparent)' : 'color-mix(in srgb, var(--color-cctv) 10%, transparent)'}
              stroke={sel ? 'var(--color-cctv)' : 'color-mix(in srgb, var(--color-cctv) 65%, transparent)'}
              strokeWidth={sel ? 1.6 : 1}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          );
        })}
        {cams.map((c) => {
          const sel = c.id === selected;
          const w = wedges.find((x) => x.id === c.id)!;
          return (
            <g key={c.id}>
              {sel && (
                <>
                  <line x1={c.x} y1={c.z} x2={w.tip.x} y2={w.tip.z} stroke="#33d1ff" strokeDasharray="4 3" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                  <circle
                    cx={w.tip.x}
                    cy={w.tip.z}
                    r={7 * px}
                    fill="#0b1118"
                    stroke="#33d1ff"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                    className="cursor-move"
                    aria-label={`Aim ${c.id}`}
                    onPointerDown={(e) => onDown(e, { kind: 'aim', id: c.id })}
                  />
                </>
              )}
              <circle
                cx={c.x}
                cy={c.z}
                r={(sel ? 8 : 6) * px}
                fill={c.enabled ? (sel ? 'var(--color-amber)' : 'var(--color-cctv)') : '#5b6573'}
                stroke="#05080c"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className="cursor-move"
                aria-label={`Move ${c.id}`}
                onPointerDown={(e) => {
                  onSelect(c.id);
                  const p = toSite(e);
                  onDown(e, { kind: 'move', id: c.id, dx: p.x - c.x, dz: p.z - c.z });
                }}
              />
              <text x={c.x + 10 * px} y={c.z - 9 * px} fontSize={11 * px} fill="var(--map-label)" stroke="var(--map-halo)" strokeWidth={3 * px} paintOrder="stroke" pointerEvents="none" fontFamily="ui-monospace, monospace">
                {c.id}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-white/80">
        {scaleBar(view.m)} · N ↑{pic.loading ? ' · rendering…' : ''}
      </div>
      {!shown && !pic.loading && (
        <div className="pointer-events-none absolute right-2 top-2 max-w-[260px] rounded bg-black/60 px-2 py-1 text-[11px] text-white/80">
          {pic.error ? 'Open Vision in another tab to see the site under the map.' : 'No picture yet.'}
        </div>
      )}
      {drag && drag.kind !== 'pan' && live[drag.id] && (
        <div className="pointer-events-none absolute right-2 top-2 rounded bg-black/70 px-2 py-1 font-mono text-[11px] text-white">
          {drag.kind === 'move' ? `E ${live[drag.id].x} m · S ${live[drag.id].z} m` : `heading ${live[drag.id].heading}° · range ${live[drag.id].range} m`}
        </div>
      )}
    </div>
  );
}

function scaleBar(m: number) {
  const per100 = 100 * m;
  const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((n) => n >= per100) ?? 5000;
  return `100 px ≈ ${nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}`;
}

function Grid({ minX, minZ, W, H }: { minX: number; minZ: number; W: number; H: number }) {
  const step = [50, 100, 250, 500, 1000, 2500].find((s) => W / s < 16) ?? 5000;
  const xs: number[] = [];
  const zs: number[] = [];
  for (let x = Math.ceil(minX / step) * step; x < minX + W; x += step) xs.push(x);
  for (let z = Math.ceil(minZ / step) * step; z < minZ + H; z += step) zs.push(z);
  return (
    <g stroke="var(--map-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke">
      {xs.map((x) => (
        <line key={`x${x}`} x1={x} y1={minZ} x2={x} y2={minZ + H} vectorEffect="non-scaling-stroke" />
      ))}
      {zs.map((z) => (
        <line key={`z${z}`} x1={minX} y1={z} x2={minX + W} y2={z} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  );
}
