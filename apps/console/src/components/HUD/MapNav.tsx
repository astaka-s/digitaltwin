import { useEffect, useRef, useState } from 'react';
import { twinApi } from '../../scene/twinApi';
import { Icon } from './ui';

/**
 * Map controls on the screen, as in Google Maps / Earth: a compass that
 * turns with the view (click: north up; drag: turn), 2D/3D tilt, zoom in and
 * out, and a card with every mouse, touch and keyboard control.
 */
export function MapNav() {
  const [heading, setHeading] = useState(0);
  const [tilted, setTilted] = useState(true);
  const [help, setHelp] = useState(false);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);

  // Follow the camera, re-rendering only when the heading or the 2D/3D state changes.
  useEffect(() => {
    let raf = 0;
    let lastH = NaN;
    let lastT: boolean | null = null;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const m = twinApi.get();
      if (!m) return;
      const h = m.heading();
      const t = m.tilt() > 0.2;
      if (!(Math.abs(h - lastH) < 0.005)) setHeading((lastH = h));
      if (t !== lastT) setTilted((lastT = t));
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);

  const deg = Math.round(((((heading * 180) / Math.PI) % 360) + 360) % 360);
  const btn = 'grid h-8 w-8 place-items-center text-ink-200 hover:bg-ink-700/70 hover:text-ink-100';

  return (
    <div className="pointer-events-auto relative flex flex-col items-center gap-2" aria-label="Map controls" role="group">
      <button
        aria-label={`Compass, heading ${deg}°: click for north up, drag to turn`}
        title={`Heading ${deg}° · click: north up · drag: turn`}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (Math.abs(dx) < 2) return;
          d.moved = true;
          d.x = e.clientX;
          twinApi.get()?.rotateBy(-dx * 0.012);
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) twinApi.get()?.northUp();
        }}
        className="panel grid h-11 w-11 cursor-pointer place-items-center rounded-full"
      >
        <svg viewBox="-20 -20 40 40" className="h-9 w-9" style={{ transform: `rotate(${-heading}rad)` }} aria-hidden>
          <path d="M0 -15 L5 0 L-5 0 Z" fill="var(--color-alarm)" />
          <path d="M0 15 L5 0 L-5 0 Z" fill="var(--color-ink-400)" />
          <text y="-16.5" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="var(--color-ink-100)">
            N
          </text>
        </svg>
      </button>
      <button
        onClick={() => twinApi.get()?.toggleTilt()}
        aria-label={tilted ? 'Look straight down (2D)' : 'Tilt the view (3D)'}
        title={tilted ? 'Look straight down (2D) · U' : 'Tilt the view (3D) · U'}
        className="panel grid h-8 w-11 place-items-center rounded-lg text-[11px] font-semibold text-ink-100 hover:text-amber"
      >
        {tilted ? '2D' : '3D'}
      </button>
      <div className="panel flex flex-col overflow-hidden rounded-lg">
        <button className={btn} onClick={() => twinApi.get()?.zoomBy(0.55)} aria-label="Zoom in" title="Zoom in · +">
          <Icon name="plus" className="h-4 w-4" />
        </button>
        <span className="mx-1.5 h-px bg-ink-700" />
        <button className={btn} onClick={() => twinApi.get()?.zoomBy(1 / 0.55)} aria-label="Zoom out" title="Zoom out · −">
          <Icon name="minus" className="h-4 w-4" />
        </button>
      </div>
      <button onClick={() => setHelp((x) => !x)} aria-expanded={help} aria-label="How to move the map" title="How to move the map" className="panel grid h-7 w-7 place-items-center rounded-full text-[12px] font-semibold text-ink-300 hover:text-ink-100">
        ?
      </button>
      {help && (
        <div role="dialog" aria-label="Map controls help" className="panel absolute bottom-0 right-full mr-2 w-[300px] rounded-xl p-3 text-[11.5px] text-ink-200">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-ink-100">Moving the map</span>
            <button onClick={() => setHelp(false)} aria-label="Close" className="text-ink-400 hover:text-ink-100">
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
          <Help
            rows={[
              ['Move', 'Drag'],
              ['Zoom', 'Scroll (toward the pointer) · double-click in · Shift + double-click out'],
              ['Turn and tilt', 'Right-drag, or Ctrl / Shift + drag'],
              ['North up', 'Click the compass · R'],
              ['2D / 3D', 'The 2D / 3D button · U'],
            ]}
          />
          <div className="mb-1 mt-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-400">Keyboard</div>
          <Help
            rows={[
              ['Move', 'Arrow keys'],
              ['Turn and tilt', 'Shift + arrow keys'],
              ['Zoom', '+ and −'],
            ]}
          />
          <div className="mb-1 mt-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-400">Touch</div>
          <Help
            rows={[
              ['Move', 'One finger'],
              ['Zoom', 'Pinch'],
              ['Turn and tilt', 'Two fingers: drag'],
            ]}
          />
        </div>
      )}
    </div>
  );
}

function Help({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[92px_1fr] gap-x-2 gap-y-1">
      {rows.map(([a, b]) => (
        <div key={a} className="contents">
          <dt className="text-ink-400">{a}</dt>
          <dd>{b}</dd>
        </div>
      ))}
    </dl>
  );
}
