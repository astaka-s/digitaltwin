import { useEffect, useRef, useState } from 'react';
import { useTwinStore } from '../../store/useTwinStore';
import { CCTV, type CctvDef } from '../../data/cctvConfig';
import { thumbRegistry, wallRegistry } from '../../scene/surveillance/pipDetections';
import { Icon, SectionTitle } from './ui';

/** Bottom-right wall of live CCTV thumbnails; click one to open the large view. */
export function CameraWall() {
  const [open, setOpen] = useState(true);
  const selected = useTwinStore((s) => (s.selection?.kind === 'camera' ? s.selection.id : null));
  const alerts = useTwinStore((s) => s.alerts);
  const alarmed = new Set(alerts.filter((a) => !a.acknowledged && a.severity !== 'info' && a.cameraId).map((a) => a.cameraId!));

  return (
    // The grid area is transparent: the scene draws the live feeds onto the canvas beneath it.
    <section className="pointer-events-auto w-[360px] shrink-0 overflow-hidden rounded-xl border border-ink-600/45 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.6)]">
      <div className="bg-ink-900/95">
        <SectionTitle
          right={
            <button onClick={() => setOpen(!open)} aria-label={open ? 'Collapse camera wall' : 'Expand camera wall'} className="text-ink-400 hover:text-ink-100">
              <Icon name="chevron" className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-90' : '-rotate-90'}`} />
            </button>
          }
        >
          <span className="flex items-center gap-2">
            Live cameras
            <span className="font-mono normal-case tracking-normal text-ok">● {CCTV.length} online</span>
          </span>
        </SectionTitle>
      </div>
      {open && (
        <div ref={(el) => void (wallRegistry.grid = el)} className="grid grid-cols-2 gap-1.5 p-2">
          {CCTV.map((c) => (
            <Tile key={c.id} def={c} selected={selected === c.id} alarm={alarmed.has(c.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

function Tile({ def, selected, alarm }: { def: CctvDef; selected: boolean; alarm: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const select = useTwinStore((s) => s.select);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    thumbRegistry.set(def.id, c);
    return () => {
      if (thumbRegistry.get(def.id) === c) thumbRegistry.delete(def.id);
    };
  }, [def.id]);

  return (
    <button
      ref={ref}
      onClick={() => select(selected ? null : { id: def.id, kind: 'camera' })}
      aria-label={`Open ${def.id} ${def.name} live view`}
      aria-pressed={selected}
      className={`group relative aspect-video overflow-hidden rounded-md text-left outline-none ring-1 transition ${
        selected ? 'ring-2 ring-amber' : alarm ? 'ring-alarm/80' : 'ring-ink-600/60 hover:ring-cctv/70'
      }`}
    >
      <div className="scanlines pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 bg-gradient-to-b from-black/70 to-transparent px-1.5 pb-2 pt-1">
        <span className={`h-1.5 w-1.5 rounded-full ${alarm ? 'bg-alarm pulse-alarm' : 'bg-alarm/90'}`} />
        <span className="font-mono text-[9.5px] font-semibold text-white">{def.id}</span>
        {def.ptz && <span className="ml-auto font-mono text-[8.5px] text-white/70">PTZ</span>}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/75 to-transparent px-1.5 pb-1 pt-3 text-[10px] text-white/90">
        {def.name}
      </div>
      <span className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100">
        <span className="rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">Open live view</span>
      </span>
    </button>
  );
}
