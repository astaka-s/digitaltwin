import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StreamPlayer } from '@platform/ui';
import { useTwinStore } from '../../store/useTwinStore';
import { CCTV, cctvVersion, onCctvChange } from '../../data/cctvConfig';
import { twin } from '../../twin/platform';
import { pipBus, type Detection } from '../../scene/surveillance/pipDetections';
import { twinApi } from '../../scene/twinApi';
import { Icon } from './ui';

const TONE: Record<Detection['tone'], string> = { ok: '#2fd4a3', warn: '#f5b301', alarm: '#ff453a', info: '#33d1ff' };

/**
 * Live AI video analytics picture-in-picture. The 3D scene is rendered from
 * the selected CCTV camera straight into the transparent viewport below; the
 * overlay canvas draws model detections projected from real scene objects.
 */
export function CctvPip() {
  const sel = useTwinStore((s) => s.selection);
  const select = useTwinStore((s) => s.select);
  const alarmed = useTwinStore((s) => s.alerts.some((a) => !a.acknowledged && a.cameraId === sel?.id && a.severity !== 'info'));
  const viewport = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [count, setCount] = useState(0);
  const [expanded, setExpanded] = useState(false);
  useSyncExternalStore(onCctvChange, cctvVersion);
  const def = sel?.kind === 'camera' ? CCTV.find((c) => c.id === sel.id) : undefined;
  /** A real camera stream instead of the simulated 3D view. */
  const real = def?.stream && def.stream.kind !== 'scene' ? def.stream : undefined;

  useEffect(() => {
    if (!def || real) return;
    twinApi.get()?.setPipElement(viewport.current);
    return () => twinApi.get()?.setPipElement(null);
  }, [def, real]);

  useEffect(() => {
    if (!def) return;
    // Real streams: boxes come from the analytics engine's recent detections for this camera.
    const fromEngine = () => {
      const now = Date.now();
      const dets: Detection[] = twin.video.recent
        .filter((d) => d.camera === def.id && d.box && now - d.at < 4000)
        .map((d) => ({ x: d.box![0], y: d.box![1], w: d.box![2], h: d.box![3], label: d.label, conf: d.confidence, tone: d.output === 'alert' ? 'alarm' : 'info' }));
      draw(def.id, dets);
    };
    const id = real ? setInterval(fromEngine, 500) : undefined;
    const off = real ? () => {} : pipBus.subscribe((camId, dets) => draw(camId, dets));
    return () => {
      clearInterval(id);
      off();
    };
    function draw(camId: string, dets: Detection[]) {
      if (camId !== def!.id) return;
      const cv = overlay.current;
      if (!cv) return;
      const W = cv.clientWidth;
      const H = cv.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== W * dpr) {
        cv.width = W * dpr;
        cv.height = H * dpr;
      }
      const g = cv.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
      for (const d of dets) {
        const x = d.x * W;
        const y = d.y * H;
        const w = d.w * W;
        const h = d.h * H;
        const c = TONE[d.tone];
        g.strokeStyle = c;
        g.lineWidth = d.tone === 'alarm' ? 2 : 1.4;
        g.strokeRect(x, y, w, h);
        // corner ticks
        const k = Math.min(10, w / 4, h / 4);
        g.lineWidth = 3;
        for (const [cx, cy, dx, dy] of [
          [x, y, 1, 1],
          [x + w, y, -1, 1],
          [x, y + h, 1, -1],
          [x + w, y + h, -1, -1],
        ]) {
          g.beginPath();
          g.moveTo(cx + dx * k, cy);
          g.lineTo(cx, cy);
          g.lineTo(cx, cy + dy * k);
          g.stroke();
        }
        const text = `${d.label}  ${(d.conf * 100).toFixed(0)}%`;
        const tw = g.measureText(text).width + 8;
        const ty = y > 16 ? y - 15 : y + h;
        g.fillStyle = c;
        g.fillRect(x, ty, tw, 15);
        g.fillStyle = '#05080c';
        g.fillText(text, x + 4, ty + 11);
      }
      setCount(dets.length);
    }
  }, [def, real]);

  if (!def) return null;
  const idx = CCTV.findIndex((c) => c.id === def.id);
  const step = (d: number) => select({ id: CCTV[(idx + d + CCTV.length) % CCTV.length].id, kind: 'camera' });
  const navBtn = 'grid h-6 w-6 place-items-center rounded-md text-ink-300 hover:bg-ink-700 hover:text-ink-100';
  return (
    <div
      className={`pointer-events-auto overflow-hidden rounded-xl border border-ink-600/50 shadow-2xl shadow-black/60 rise ${
        expanded ? 'absolute bottom-0 left-1/2 z-10 w-full max-w-[1120px] -translate-x-1/2' : 'w-[640px]'
      }`}
    >
      <div className="flex items-center gap-2 bg-ink-900/95 px-3 py-2">
        <span className={`h-2 w-2 rounded-full ${alarmed ? 'bg-alarm pulse-alarm' : 'bg-alarm/90'}`} />
        <span className="font-mono text-[11px] text-ink-100">{def.id}</span>
        <span className="truncate text-[12px] text-ink-200">{def.name}</span>
        <span className="flex-1" />
        <span className="rounded bg-cctv/12 px-1.5 py-0.5 text-[10px] text-cctv">{def.profileLabel}</span>
        <span className="mx-1 h-4 w-px bg-ink-600" />
        <button onClick={() => step(-1)} aria-label="Previous camera" className={navBtn}>
          <Icon name="chevron" className="w-3.5 h-3.5 rotate-180" />
        </button>
        <span className="font-mono text-[10px] text-ink-400 tabular">
          {idx + 1}/{CCTV.length}
        </span>
        <button onClick={() => step(1)} aria-label="Next camera" className={navBtn}>
          <Icon name="chevron" className="w-3.5 h-3.5" />
        </button>
        <button onClick={() => setExpanded(!expanded)} aria-label={expanded ? 'Shrink live view' : 'Enlarge live view'} className={navBtn}>
          <Icon name={expanded ? 'shrink' : 'expand'} className="w-3.5 h-3.5" />
        </button>
        <button onClick={() => select(null)} aria-label="Close camera feed" className={navBtn}>
          <Icon name="close" className="w-3.5 h-3.5" />
        </button>
      </div>
      {/* Transparent hole: the WebGL canvas renders the CCTV view underneath. */}
      <div ref={viewport} className="relative aspect-video w-full">
        {real && <StreamPlayer stream={real} sub={!expanded} className="absolute inset-0" />}
        <canvas ref={overlay} className="absolute inset-0 h-full w-full" />
        <div className="scanlines pointer-events-none absolute inset-0" />
        <div className="pointer-events-none absolute left-2 top-2 font-mono text-[10px] text-white/85 [text-shadow:0_1px_2px_#000]">
          REC ● {def.ptz ? 'PTZ' : 'FIXED'} · {def.fov}° · {real ? real.kind.toUpperCase() : '1080p25'}
        </div>
        <PipClock />
        <div className="pointer-events-none absolute bottom-2 left-2 font-mono text-[10px] text-white/85 [text-shadow:0_1px_2px_#000]">
          {count} objects · {real ? 'analytics engine' : 'edge NPU · 38 ms'}
        </div>
      </div>
      <div className="flex items-center gap-2 bg-ink-900/95 px-3 py-2 text-[11px]">
        <button onClick={() => twinApi.get()?.flyToEntity(def.id)} className="flex items-center gap-1 rounded-md bg-ink-700 px-2 py-1 text-ink-100 hover:bg-ink-600">
          <Icon name="target" className="w-3.5 h-3.5" /> Locate camera
        </button>
        <span className="text-ink-400">
          Range {def.range} m · mast {def.mastHeight} m
        </span>
        {def.vmsUrl && (
          <a href={def.vmsUrl} target="_blank" rel="noreferrer" className="ml-auto text-cctv hover:underline">
            Recordings
          </a>
        )}
      </div>
    </div>
  );
}

function PipClock() {
  const [t, setT] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setT(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="pointer-events-none absolute right-2 top-2 font-mono text-[10px] text-white/85 [text-shadow:0_1px_2px_#000]">
      {t.toISOString().slice(0, 19).replace('T', ' ')}
    </div>
  );
}
