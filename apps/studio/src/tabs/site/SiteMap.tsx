import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useConsoleImage } from '../../lib/cameras';

export interface MapView {
  cx: number;
  cz: number;
  /** metres per pixel */
  m: number;
}

export interface MapCtx {
  /** One screen pixel in metres (for sizes that stay constant on screen). */
  px: number;
  /** Start dragging something: moves arrive in site coordinates until the pointer is released. */
  drag: (e: React.PointerEvent, onMove: (p: { x: number; z: number }) => void, onEnd?: () => void) => void;
}

/**
 * A top-down site map: the picture is rendered by the running Console from
 * the 3D site (so uploaded imagery, placed models and terrain show as they
 * will), with SVG drawn on top in site coordinates (x east, z south). Drag to
 * pan, scroll to zoom; children draw and handle their own shapes.
 */
export function SiteMap({
  fit,
  fitKey,
  onPoint,
  onMovePointer,
  cursor,
  children,
  label,
}: {
  /** Points the view fits to when fitKey changes. */
  fit: [number, number][];
  fitKey: string;
  /** A click on the map (not on a shape) in site coordinates. */
  onPoint?: (p: { x: number; z: number }, e: React.PointerEvent) => void;
  onMovePointer?: (p: { x: number; z: number } | null) => void;
  cursor?: string;
  children: (ctx: MapCtx) => ReactNode;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [view, setView] = useState<MapView>({ cx: 1200, cz: 1000, m: 3 });
  const [pan, setPan] = useState<{ x: number; y: number; view: MapView; moved: boolean } | null>(null);
  const dragRef = useRef<{ onMove: (p: { x: number; z: number }) => void; onEnd?: () => void } | null>(null);
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const pts = fit.length ? fit : [[0, 0] as [number, number], [2600, 1900] as [number, number]];
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    const pad = 60;
    const w = Math.max(200, Math.max(...xs) - Math.min(...xs) + pad * 2);
    const h = Math.max(150, Math.max(...zs) - Math.min(...zs) + pad * 2);
    setView({ cx: (Math.max(...xs) + Math.min(...xs)) / 2, cz: (Math.max(...zs) + Math.min(...zs)) / 2, m: Math.max(w / size.w, h / size.h) });
  }, [fitKey, size.w > 0 && size.h > 0]);

  const W = size.w * view.m;
  const H = size.h * view.m;
  const minX = view.cx - W / 2;
  const minZ = view.cz - H / 2;

  const [req, setReq] = useState<{ minX: number; minZ: number; maxX: number; maxZ: number } | null>(null);
  useEffect(() => {
    if (pan || dragging) return;
    const t = setTimeout(() => setReq({ minX: Math.round(minX), minZ: Math.round(minZ), maxX: Math.round(minX + W), maxZ: Math.round(minZ + H) }), 350);
    return () => clearTimeout(t);
  }, [minX, minZ, W, H, !!pan, dragging]);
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

  const ctx: MapCtx = {
    px: view.m,
    drag: (e, onMove, onEnd) => {
      e.stopPropagation();
      box.current!.setPointerCapture(e.pointerId);
      dragRef.current = { onMove, onEnd };
      setDragging(true);
    },
  };

  return (
    <div
      ref={box}
      className={`relative h-full min-h-[360px] w-full touch-none select-none overflow-hidden bg-[#121a14] ${cursor ?? (pan ? 'cursor-grabbing' : 'cursor-grab')}`}
      onPointerDown={(e) => {
        box.current!.setPointerCapture(e.pointerId);
        setPan({ x: e.clientX, y: e.clientY, view, moved: false });
      }}
      onPointerMove={(e) => {
        onMovePointer?.(toSite(e));
        if (dragRef.current) return dragRef.current.onMove(toSite(e));
        if (!pan) return;
        const moved = pan.moved || Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 4;
        if (moved) setView({ ...pan.view, cx: pan.view.cx - (e.clientX - pan.x) * pan.view.m, cz: pan.view.cz - (e.clientY - pan.y) * pan.view.m });
        if (moved !== pan.moved) setPan({ ...pan, moved });
      }}
      onPointerUp={(e) => {
        if (dragRef.current) {
          dragRef.current.onEnd?.();
          dragRef.current = null;
          setDragging(false);
          return;
        }
        if (pan && !pan.moved) onPoint?.(toSite(e), e);
        setPan(null);
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setDragging(false);
        setPan(null);
      }}
      onPointerLeave={() => onMovePointer?.(null)}
      onWheel={(e) => {
        const p = toSite(e);
        const k = Math.exp(e.deltaY * 0.0015);
        const m = Math.min(20, Math.max(0.03, view.m * k));
        setView({ m, cx: p.x + (view.cx - p.x) * (m / view.m), cz: p.z + (view.cz - p.z) * (m / view.m) });
      }}
      aria-label={label}
    >
      <svg className="absolute inset-0 h-full w-full" viewBox={`${minX} ${minZ} ${W} ${H}`} preserveAspectRatio="none">
        {shown ? (
          <image href={shown.image} x={shown.b.minX} y={shown.b.minZ} width={shown.b.maxX - shown.b.minX} height={shown.b.maxZ - shown.b.minZ} preserveAspectRatio="none" />
        ) : (
          <Grid minX={minX} minZ={minZ} W={W} H={H} />
        )}
        {children(ctx)}
      </svg>
      {!shown && (
        <div className="pointer-events-none absolute left-3 top-3 rounded bg-black/60 px-2 py-1 text-[11px] text-white/80">
          {pic.loading ? 'Asking the Console for the site picture…' : 'Open the Console to see the site under the map.'}
        </div>
      )}
      <ScaleBar m={view.m} />
    </div>
  );
}

function Grid({ minX, minZ, W, H }: { minX: number; minZ: number; W: number; H: number }) {
  const step = 10 ** Math.floor(Math.log10(Math.max(W, H) / 4));
  const lines: ReactNode[] = [];
  for (let x = Math.ceil(minX / step) * step; x < minX + W; x += step) lines.push(<line key={`x${x}`} x1={x} y1={minZ} x2={x} y2={minZ + H} stroke="rgba(255,255,255,0.06)" vectorEffect="non-scaling-stroke" />);
  for (let z = Math.ceil(minZ / step) * step; z < minZ + H; z += step) lines.push(<line key={`z${z}`} x1={minX} y1={z} x2={minX + W} y2={z} stroke="rgba(255,255,255,0.06)" vectorEffect="non-scaling-stroke" />);
  return <g>{lines}</g>;
}

function ScaleBar({ m }: { m: number }) {
  const target = 100 * m;
  const nice = [1, 2, 5].map((k) => k * 10 ** Math.floor(Math.log10(target))).filter((v) => v <= target).pop() ?? target;
  return (
    <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-col items-start gap-0.5 text-[10.5px] text-white/85">
      <span>{nice >= 1000 ? `${nice / 1000} km` : `${nice} m`}</span>
      <span className="h-1 border-x border-b border-white/80" style={{ width: nice / m }} />
    </div>
  );
}
