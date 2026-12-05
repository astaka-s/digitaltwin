import { useRef, type ReactNode } from 'react';
import { PANELS, useLayout, useWorkspace, type PanelId, type Side } from '../../store/useWorkspace';
import { Icon } from './ui';

/**
 * Window chrome for a HUD panel: drag the title bar to move it (drop on the
 * left or right column to dock, anywhere else to float), and use the buttons
 * to minimise, maximise, dock/float or close it. Floating panels resize from
 * the bottom-right corner. State lives in the workspace store (per role).
 */

const MARGIN = 8;

function HeadButton({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="grid h-5 w-5 shrink-0 place-items-center rounded text-ink-400 hover:bg-ink-700 hover:text-ink-100"
    >
      <Icon name={icon} className="h-3.5 w-3.5" />
    </button>
  );
}

/** Topmost visible docked-column element for a side, if it is on screen. */
function columnAt(px: number, py: number): { side: Side; el: HTMLElement } | null {
  for (const el of document.querySelectorAll<HTMLElement>('[data-dock-col]')) {
    const r = el.getBoundingClientRect();
    if (px >= r.left - 24 && px <= r.right + 24 && py >= r.top - 12 && py <= r.bottom + 12) return { side: el.dataset.dockCol as Side, el };
  }
  return null;
}

function dockIndex(col: HTMLElement, py: number, self: PanelId) {
  const items = [...col.querySelectorAll<HTMLElement>(':scope > [data-panel]')].filter((e) => e.dataset.panel !== self);
  for (let i = 0; i < items.length; i++) {
    const r = items[i].getBoundingClientRect();
    if (py < r.top + r.height / 2) return i;
  }
  return items.length;
}

export function hudTop() {
  return (document.querySelector('[data-hud-top]')?.getBoundingClientRect().bottom ?? 80) + 12;
}

export function clampRect(x: number, y: number, w: number, h: number | null) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ww = Math.min(w, vw - 2 * MARGIN);
  return {
    x: Math.round(Math.min(Math.max(MARGIN, x), vw - Math.min(ww, 160) - MARGIN)),
    y: Math.round(Math.min(Math.max(hudTop() - 4, y), vh - 44)),
    w: Math.round(ww),
    h: h == null ? null : Math.round(Math.min(h, vh - MARGIN * 2)),
  };
}

export function Panel({
  id,
  title,
  summary,
  right,
  children,
  className = '',
}: {
  id: PanelId;
  title?: ReactNode;
  /** Shown in the title bar while minimised. */
  summary?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const st = useLayout().panels[id];
  const ws = useWorkspace;
  const root = useRef<HTMLElement>(null);
  const def = PANELS[id];
  const floating = st.dock === null;

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0 || st.max) return;
    // No text selection or native drag while moving a panel.
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const el = root.current!;
    const r = el.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const dx = sx - r.left;
    const dy = sy - r.top;
    let moving = false;
    ws.getState().raise(id);
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      if (!moving) {
        moving = true;
        document.body.classList.add('panel-dragging');
        // Lift a docked panel out of its column at its current size.
        if (!floating) ws.getState().float(id, { x: r.left, y: r.top, w: r.width, h: st.min ? null : r.height });
      }
      const p = clampRect(ev.clientX - dx, ev.clientY - dy, r.width, null);
      ws.getState().patch(id, { x: p.x, y: p.y });
      const col = columnAt(ev.clientX, ev.clientY);
      ws.getState().setHint(col ? { id, side: col.side, index: dockIndex(col.el, ev.clientY, id), h: st.min ? 40 : Math.min(r.height, 160) } : null);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.classList.remove('panel-dragging');
      const hint = ws.getState().hint;
      ws.getState().setHint(null);
      if (!moving) return;
      if (hint && hint.id === id) ws.getState().dock(id, hint.side, hint.index);
      else {
        const p = clampRect(ev.clientX - dx, ev.clientY - dy, r.width, null);
        ws.getState().patch(id, { x: p.x, y: p.y });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const startResize = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const r = root.current!.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    document.body.classList.add('panel-resizing');
    const move = (ev: PointerEvent) => {
      const w = Math.max(def.minW, Math.min(window.innerWidth - r.left - MARGIN, r.width + ev.clientX - sx));
      const h = Math.max(def.minH, Math.min(window.innerHeight - r.top - MARGIN, r.height + ev.clientY - sy));
      ws.getState().patch(id, { w: Math.round(w), h: Math.round(h) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('panel-resizing');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const toggleDock = () => {
    if (floating) {
      // Back to the column it fits best (the nearer screen edge).
      const r = root.current!.getBoundingClientRect();
      const side: Side = r.left + r.width / 2 < window.innerWidth / 2 ? 'left' : 'right';
      ws.getState().dock(id, side, 99);
    } else {
      const r = root.current!.getBoundingClientRect();
      ws.getState().float(id, clampRect(r.left + 40, r.top + 24, r.width, st.min ? null : Math.max(r.height, def.minH)));
    }
  };

  let style: React.CSSProperties | undefined;
  let place = '';
  if (st.max) {
    place = 'fixed';
    style = { left: 12, right: 12, top: hudTop(), bottom: 12, zIndex: 60 };
  } else if (floating) {
    const p = clampRect(st.x, st.y, st.w, st.h);
    place = 'fixed';
    style = { left: p.x, top: p.y, width: p.w, height: st.min ? undefined : (p.h ?? undefined), maxHeight: `calc(100vh - ${p.y + MARGIN}px)`, zIndex: 40 + st.z };
  }
  const growDocked = !floating && !st.max && def.grow && !st.min;

  return (
    <section
      ref={root}
      data-panel={id}
      onPointerDownCapture={() => floating && ws.getState().raise(id)}
      className={`panel pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-xl ${place} ${growDocked ? 'flex-1' : 'shrink-0'} ${
        floating || st.max ? 'shadow-2xl shadow-black/50 ring-1 ring-ink-600/50' : ''
      } ${className}`}
      style={style}
    >
      <header
        onPointerDown={startDrag}
        onDoubleClick={() => ws.getState().patch(id, { max: !st.max })}
        className={`flex shrink-0 touch-none select-none items-center gap-1.5 py-1.5 pl-2 pr-1.5 ${st.max ? '' : 'cursor-grab active:cursor-grabbing'}`}
        title="Drag to move · drop on a side column to dock · double-click to maximise"
      >
        <Icon name="grip" className="h-3.5 w-3.5 shrink-0 text-ink-500" />
        <h3 className="max-w-[70%] shrink-0 truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-300">{title ?? def.title}</h3>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {st.min && summary && <span className="truncate text-[10.5px] text-ink-400">{summary}</span>}
          {right}
        </span>
        <span className="flex shrink-0 items-center">
          <HeadButton icon={st.min ? 'restore' : 'minimize'} label={st.min ? 'Restore' : 'Minimise'} onClick={() => ws.getState().patch(id, { min: !st.min, max: false })} />
          <HeadButton icon={st.max ? 'shrink' : 'expand'} label={st.max ? 'Restore size' : 'Maximise'} onClick={() => ws.getState().patch(id, { max: !st.max, min: false })} />
          {!st.max && <HeadButton icon={floating ? 'dock' : 'popout'} label={floating ? 'Dock to the side' : 'Float'} onClick={toggleDock} />}
          <HeadButton icon="close" label="Close (re-open from Layout)" onClick={() => ws.getState().patch(id, { hidden: true, max: false })} />
        </span>
      </header>
      {!st.min && <div className="scroll-thin relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">{children}</div>}
      {floating && !st.min && !st.max && (
        <div
          onPointerDown={startResize}
          aria-hidden
          title="Drag to resize"
          className="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize touch-none"
          style={{ background: 'linear-gradient(135deg, transparent 55%, rgb(138 154 171 / 0.55) 55%, rgb(138 154 171 / 0.55) 62%, transparent 62%, transparent 72%, rgb(138 154 171 / 0.55) 72%, rgb(138 154 171 / 0.55) 79%, transparent 79%)' }}
        />
      )}
    </section>
  );
}

/** A docked column: renders its panels in order, with the drop marker while one is dragged over it. */
export function DockColumn({ side, render }: { side: Side; render: (id: PanelId) => ReactNode }) {
  const layout = useLayout();
  const hint = useWorkspace((s) => s.hint);
  const setColumn = useWorkspace((s) => s.setColumn);
  const width = side === 'left' ? layout.leftW : layout.rightW;
  const ids = (Object.keys(layout.panels) as PanelId[])
    .filter((id) => layout.panels[id].dock === side && !layout.panels[id].hidden && !layout.panels[id].max)
    .sort((a, b) => layout.panels[a].order - layout.panels[b].order);
  const nodes: ReactNode[] = ids.map((id) => (
    <div key={id} data-panel={id} className={`flex min-h-0 flex-col ${PANELS[id].grow && !layout.panels[id].min ? 'flex-1' : 'shrink-0'}`}>
      {render(id)}
    </div>
  ));
  if (hint && hint.side === side) {
    nodes.splice(
      Math.min(hint.index, nodes.length),
      0,
      <div key="__drop" aria-hidden className="shrink-0 rounded-xl border-2 border-dashed border-cctv/60 bg-cctv/10" style={{ height: hint.h }} />,
    );
  }

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const sx = e.clientX;
    document.body.classList.add('panel-resizing-x');
    const move = (ev: PointerEvent) => {
      const d = (ev.clientX - sx) * (side === 'left' ? 1 : -1);
      setColumn(side, Math.max(200, Math.min(side === 'left' ? 520 : 620, width + d)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('panel-resizing-x');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="relative flex min-h-0 shrink-0" style={{ width }}>
      <div data-dock-col={side} className={`flex min-h-0 w-full flex-col gap-3 ${side === 'left' ? 'scroll-thin overflow-y-auto' : ''}`}>
        {nodes}
        {/* Empty column still accepts drops. */}
        {!ids.length && !hint && <div className="pointer-events-none h-full" />}
      </div>
      <div
        onPointerDown={startResize}
        title="Drag to resize the column"
        className={`pointer-events-auto absolute bottom-0 top-0 w-2 cursor-col-resize touch-none ${side === 'left' ? '-right-2' : '-left-2'} hover:bg-cctv/20`}
      />
    </div>
  );
}

/** Panels not docked in a column (floating or maximised). */
export function FloatingPanels({ render }: { render: (id: PanelId) => ReactNode }) {
  const layout = useLayout();
  const ids = (Object.keys(layout.panels) as PanelId[]).filter((id) => !layout.panels[id].hidden && (layout.panels[id].dock === null || layout.panels[id].max));
  return <>{ids.map((id) => <div key={id}>{render(id)}</div>)}</>;
}
