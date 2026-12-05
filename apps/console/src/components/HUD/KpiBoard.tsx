import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './ui';
import { defaultLayout, useWorkspace, type CardId, type CardState, type Size } from '../../store/useWorkspace';

/**
 * Re-arrangeable KPI cards. Each card can be:
 *   · dragged within the top bar to reorder, or out of it to float anywhere
 *     on screen (and dragged back in to dock);
 *   · resized in four steps (S / M / L / XL), individually or all at once;
 *   · minimised to a one-line chip.
 * The layout is saved per browser. Keyboard: focus a card, ←/→ to reorder,
 * +/− to resize, M to minimise.
 */

export { CARD_IDS, type CardId, type Size } from '../../store/useWorkspace';

export const SIZES = [
  { name: 'S', label: 9.5, value: 17, unit: 10, sub: 9.5, pad: 12, gauge: 40 },
  { name: 'M', label: 11, value: 22, unit: 12, sub: 11, pad: 15, gauge: 52 },
  { name: 'L', label: 12.5, value: 29, unit: 14, sub: 12.5, pad: 18, gauge: 64 },
  { name: 'XL', label: 14, value: 38, unit: 16, sub: 14, pad: 22, gauge: 80 },
] as const;
export type Sz = (typeof SIZES)[number];

export interface CardDef {
  label: string;
  value: string;
  unit?: string;
  tone?: 'ok' | 'warn' | 'alarm';
  title?: string;
  /** Third line (plain text or a custom node such as the strip-ratio gauge). */
  sub?: (sz: Sz) => ReactNode;
}

function defaults(): CardState[] {
  const ws = useWorkspace.getState();
  return defaultLayout(ws.role).kpi;
}

const toneClass = (t: CardDef['tone']) => (t === 'alarm' ? 'text-alarm' : t === 'warn' ? 'text-warn' : t === 'ok' ? 'text-ok' : 'text-ink-100');

function ToolButton({ icon, label, onClick, disabled }: { icon: string; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="grid h-4 w-4 place-items-center rounded text-ink-300 hover:bg-ink-700 hover:text-ink-100 disabled:opacity-30 disabled:hover:bg-transparent"
    >
      <Icon name={icon} className="h-3 w-3" />
    </button>
  );
}

interface CardProps {
  def: CardDef;
  st: CardState;
  floating?: boolean;
  ghost?: boolean;
  onGrab?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onKey?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onSize?: (d: 1 | -1) => void;
  onMin?: () => void;
  onFloat?: () => void;
  onHide?: () => void;
  onResize?: (e: React.PointerEvent) => void;
  innerRef?: (el: HTMLDivElement | null) => void;
}

function Card({ def, st, floating, ghost, onGrab, onKey, onSize, onMin, onFloat, onHide, onResize, innerRef }: CardProps) {
  const sz = SIZES[st.size];
  const color = toneClass(def.tone);
  const tools = !ghost && (
    <div className="absolute right-0.5 top-0.5 z-10 flex gap-px rounded-md bg-ink-900/95 p-px opacity-0 shadow ring-1 ring-ink-700 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 group-focus:opacity-100">
      {!st.min && <ToolButton icon="minus" label={`Smaller ${def.label} card`} disabled={st.size === 0} onClick={() => onSize?.(-1)} />}
      {!st.min && <ToolButton icon="plus" label={`Larger ${def.label} card`} disabled={st.size === 3} onClick={() => onSize?.(1)} />}
      <ToolButton icon={st.min ? 'restore' : 'minimize'} label={st.min ? `Restore ${def.label} card` : `Minimise ${def.label} card`} onClick={() => onMin?.()} />
      <ToolButton icon={floating ? 'dock' : 'popout'} label={floating ? `Dock ${def.label} in the top bar` : `Float ${def.label} card`} onClick={() => onFloat?.()} />
      <ToolButton icon="close" label={`Hide ${def.label} (re-open from Layout)`} onClick={() => onHide?.()} />
    </div>
  );
  const grip = floating && !ghost && !st.min && (
    <div
      aria-hidden
      title="Drag to resize"
      onPointerDown={(e) => {
        e.stopPropagation();
        onResize?.(e);
      }}
      className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize touch-none opacity-0 transition-opacity group-hover:opacity-100"
      style={{ background: 'linear-gradient(135deg, transparent 55%, rgb(138 154 171 / 0.7) 55%, rgb(138 154 171 / 0.7) 64%, transparent 64%, transparent 74%, rgb(138 154 171 / 0.7) 74%, rgb(138 154 171 / 0.7) 83%, transparent 83%)' }}
    />
  );
  const base = `group relative flex shrink-0 select-none touch-none flex-col justify-center text-left outline-none focus-visible:ring-2 focus-visible:ring-amber ${
    ghost ? 'cursor-grabbing' : 'cursor-grab'
  } ${floating || ghost ? 'panel rounded-xl' : 'border-l border-ink-700/70 hover:bg-ink-800/50'}`;
  const tip = `${def.title ? def.title + '\n\n' : ''}Drag to move · drag out of the bar to float it`;

  if (st.min) {
    return (
      <div ref={innerRef} data-card={st.id} data-min="" tabIndex={0} title={tip} onPointerDown={onGrab} onKeyDown={onKey} className={`${base} px-2.5 py-1`}>
        {tools}
        <span className="flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="text-[9px] uppercase tracking-[0.12em] text-ink-400">{def.label}</span>
          <span className={`font-mono text-[12px] font-semibold tabular ${color}`}>{def.value}</span>
        </span>
      </div>
    );
  }
  return (
    <div
      ref={innerRef}
      data-card={st.id}
      tabIndex={0}
      title={tip}
      onPointerDown={onGrab}
      onKeyDown={onKey}
      className={`${base} py-1.5`}
      style={{ paddingLeft: sz.pad, paddingRight: sz.pad + (floating ? 4 : 0) }}
    >
      {tools}
      {grip}
      <span className="whitespace-nowrap uppercase tracking-[0.13em] text-ink-400" style={{ fontSize: sz.label }}>
        {def.label}
      </span>
      <span className="flex items-baseline gap-1 whitespace-nowrap">
        <span className={`font-mono font-semibold leading-tight tabular ${color}`} style={{ fontSize: sz.value }}>
          {def.value}
        </span>
        {def.unit && (
          <span className="text-ink-400" style={{ fontSize: sz.unit }}>
            {def.unit}
          </span>
        )}
      </span>
      {def.sub && (
        <span className="whitespace-nowrap font-mono tabular text-ink-400" style={{ fontSize: sz.sub }}>
          {def.sub(sz)}
        </span>
      )}
    </div>
  );
}

interface Drag {
  id: CardId;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  w: number;
  h: number;
  x: number;
  y: number;
  active: boolean;
  /** Insertion index among docked cards, or null when dropping as a floating card. */
  dock: number | null;
}

/**
 * Owns the card layout. Renders the docked cards (inline in the title bar
 * when they fit, otherwise as a full-width row) and the floating cards in a
 * portal, plus the S/M/L/reset controls via `controls`.
 */
export function useKpiBoard(defs: Record<CardId, CardDef>) {
  const all = useWorkspace((s) => s.layouts[s.role].kpi);
  const setKpi = useWorkspace((s) => s.setKpi);
  const setCards = useCallback((v: CardState[] | ((cs: CardState[]) => CardState[])) => setKpi(typeof v === 'function' ? v : () => v), [setKpi]);
  // Hidden cards keep their place in the saved order but are not drawn.
  const cards = all.filter((c) => !c.hidden);

  const patch = useCallback((id: CardId, p: Partial<CardState>) => setCards((cs) => cs.map((c) => (c.id === id ? { ...c, ...p } : c))), [setCards]);
  const moveTo = useCallback((id: CardId, index: number, float: CardState['float']) => {
    setCards((cs) => {
      const card = cs.find((c) => c.id === id)!;
      const rest = cs.filter((c) => c.id !== id);
      const docked = rest.filter((c) => !c.float && !c.hidden);
      const next = { ...card, float };
      if (float) return [...rest, next];
      // Insert before the docked card currently at `index`.
      const before = docked[index];
      const at = before ? rest.indexOf(before) : rest.length;
      return [...rest.slice(0, at), next, ...rest.slice(at)];
    });
  }, [setCards]);

  /** Floating card corner drag: every ~45 px steps the card one size up or down. */
  const resize = (st: CardState) => (e: React.PointerEvent) => {
    const sx = e.clientX;
    const sy = e.clientY;
    const from = st.size;
    document.body.classList.add('panel-resizing');
    const move = (ev: PointerEvent) => {
      const steps = Math.round((ev.clientX - sx + (ev.clientY - sy)) / 45);
      const size = Math.max(0, Math.min(3, from + steps)) as Size;
      setCards((cs) => cs.map((c) => (c.id === st.id && c.size !== size ? { ...c, size } : c)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('panel-resizing');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const refs = useRef(new Map<CardId, HTMLDivElement>());
  const dockZone = useRef<HTMLElement | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  const docked = cards.filter((c) => !c.float);
  const floating = cards.filter((c) => c.float);

  const dockIndexAt = (px: number, py: number, id: CardId) => {
    const zone = dockZone.current?.getBoundingClientRect();
    if (!zone || px < zone.left - 8 || px > zone.right + 8 || py < zone.top - 16 || py > zone.bottom + 16) return null;
    const list = cards.filter((c) => !c.float && c.id !== id);
    for (let i = 0; i < list.length; i++) {
      const r = refs.current.get(list[i].id)?.getBoundingClientRect();
      if (!r) continue;
      if (py < r.top || (py <= r.bottom && px < r.left + r.width / 2)) return i;
    }
    return list.length;
  };

  // Global pointer tracking while a card is held.
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current!;
      const active = d.active || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4;
      setDrag({ ...d, active, x: e.clientX, y: e.clientY, dock: active ? dockIndexAt(e.clientX, e.clientY, d.id) : d.dock });
    };
    const up = (e: PointerEvent) => {
      const d = dragRef.current!;
      setDrag(null);
      if (!d.active) return;
      const dock = dockIndexAt(e.clientX, e.clientY, d.id);
      if (dock !== null) moveTo(d.id, dock, null);
      else moveTo(d.id, 0, clampFloat(e.clientX - d.dx, e.clientY - d.dy, d.w, d.h));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id]);

  const grab = (st: CardState) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const r = e.currentTarget.getBoundingClientRect();
    setDrag({
      id: st.id,
      startX: e.clientX,
      startY: e.clientY,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      w: r.width,
      h: r.height,
      x: e.clientX,
      y: e.clientY,
      active: false,
      dock: null,
    });
  };

  const keys = (st: CardState) => (e: React.KeyboardEvent<HTMLDivElement>) => {
    const k = e.key;
    if (k === '+' || k === '=') patch(st.id, { size: Math.min(3, st.size + 1) as Size });
    else if (k === '-') patch(st.id, { size: Math.max(0, st.size - 1) as Size });
    else if (k.toLowerCase() === 'm') patch(st.id, { min: !st.min });
    else if ((k === 'ArrowLeft' || k === 'ArrowRight') && !st.float) {
      const i = docked.findIndex((c) => c.id === st.id);
      const j = k === 'ArrowLeft' ? Math.max(0, i - 1) : Math.min(docked.length - 1, i + 1);
      // Index into the docked list without this card: insert before that card.
      moveTo(st.id, j, null);
      requestAnimationFrame(() => refs.current.get(st.id)?.focus());
    } else return;
    e.preventDefault();
    e.stopPropagation(); // keep twin shortcuts (M = focus view) from firing
  };

  const cardFor = (st: CardState, floatingCard: boolean) => (
    <Card
      key={st.id}
      def={defs[st.id]}
      st={st}
      floating={floatingCard}
      onGrab={grab(st)}
      onKey={keys(st)}
      onSize={(d) => patch(st.id, { size: Math.max(0, Math.min(3, st.size + d)) as Size })}
      onMin={() => patch(st.id, { min: !st.min })}
      onHide={() => patch(st.id, { hidden: true, float: null })}
      onResize={resize(st)}
      onFloat={() => {
        if (floatingCard) moveTo(st.id, docked.length, null);
        else {
          const r = refs.current.get(st.id)?.getBoundingClientRect();
          moveTo(st.id, 0, clampFloat((r?.left ?? 300) + 12, (r?.bottom ?? 80) + 24, r?.width ?? 160, r?.height ?? 60));
        }
      }}
      innerRef={(el) => {
        if (el) refs.current.set(st.id, el);
        else refs.current.delete(st.id);
      }}
    />
  );

  const dragging = drag?.active ? drag : null;
  const placeholder = dragging && dragging.dock !== null && (
    <div
      key="__ph"
      aria-hidden
      className="shrink-0 rounded-lg border border-dashed border-amber/60 bg-amber/5"
      style={{ width: dragging.w, minHeight: Math.min(dragging.h, 52) }}
    />
  );

  /** Docked cards in order, with the drop placeholder spliced in while dragging. */
  const dockedNodes = () => {
    const list = docked.filter((c) => c.id !== dragging?.id).map((c) => cardFor(c, false));
    if (placeholder) list.splice(dragging!.dock!, 0, placeholder);
    return list;
  };

  const setAll = (size: Size) => setCards((cs) => cs.map((c) => ({ ...c, size })));
  const reset = () => setCards(defaults());
  const allSize = cards.length && cards.every((c) => c.size === cards[0].size) ? cards[0].size : null;
  const customised = JSON.stringify(all) !== JSON.stringify(defaults());

  const overlay = createPortal(
    <div className="pointer-events-none fixed inset-0 z-30">
      {floating
        .filter((c) => c.id !== dragging?.id)
        .map((c) => {
          const p = clampFloat(c.float!.x, c.float!.y, 120, 40);
          return (
            <div key={c.id} className="pointer-events-auto absolute" style={{ left: p.x, top: p.y }}>
              {cardFor(c, true)}
            </div>
          );
        })}
      {dragging && (
        <div className="absolute opacity-90 shadow-2xl shadow-black/60" style={{ left: dragging.x - dragging.dx, top: dragging.y - dragging.dy }}>
          <Card def={defs[dragging.id]} st={cards.find((c) => c.id === dragging.id)!} ghost />
        </div>
      )}
    </div>,
    document.body,
  );

  return { docked, dockedNodes, dockZone, overlay, setAll, reset, allSize, customised, dragging: !!dragging };
}

function clampFloat(x: number, y: number, w: number, h: number) {
  return {
    x: Math.round(Math.min(Math.max(4, x), window.innerWidth - Math.min(w, 120))),
    y: Math.round(Math.min(Math.max(4, y), window.innerHeight - Math.min(h, 40))),
  };
}

/** S / M / L / XL for every card, plus reset. */
export function BoardControls({ allSize, setAll, reset, customised }: { allSize: Size | null; setAll: (s: Size) => void; reset: () => void; customised: boolean }) {
  return (
    <div className="flex items-center gap-1.5 border-l border-ink-700/70 px-2.5">
      <div role="radiogroup" aria-label="Size of all KPI cards" className="flex rounded-md border border-ink-700 bg-ink-900 p-0.5">
        {SIZES.map((s, i) => (
          <button
            key={s.name}
            role="radio"
            aria-checked={allSize === i}
            aria-label={`All KPI cards ${s.name}`}
            title={`All cards ${s.name}. Hover a card for its own size, minimise and float controls; drag to move.`}
            onClick={() => setAll(i as Size)}
            className={`h-5 min-w-5 rounded px-0.5 text-[10px] font-semibold transition-colors ${allSize === i ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
          >
            {s.name}
          </button>
        ))}
      </div>
      <button
        onClick={reset}
        disabled={!customised}
        title="Reset card layout"
        aria-label="Reset KPI card layout"
        className="rounded p-0.5 text-ink-400 hover:text-ink-100 disabled:opacity-30"
      >
        <Icon name="reset" className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Measures whether the docked cards fit inline beside the title, given the header width. */
export function useInlineFit(enabled: boolean, frozen = false) {
  const headerRef = useRef<HTMLElement>(null);
  const inlineRef = useRef<HTMLDivElement | null>(null);
  const [headerW, setHeaderW] = useState(Infinity);
  const [neededW, setNeededW] = useState(0);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeaderW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const inline = enabled && headerW >= neededW;
  useLayoutEffect(() => {
    const el = inlineRef.current;
    const h = headerRef.current;
    if (!inline || frozen || !el || !h) return;
    if (el.scrollWidth > el.clientWidth + 1) setNeededW(h.clientWidth - el.clientWidth + el.scrollWidth);
  });
  // Re-try inline whenever the card set shrinks (e.g. a card floated away or minimised).
  const reset = useCallback(() => setNeededW(0), []);
  return { headerRef, inlineRef, inline, reset };
}
