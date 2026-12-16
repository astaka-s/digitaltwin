import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cardIds, PANEL_IDS, PANELS, ROLES, useLayout, useWorkspace } from '../../store/useWorkspace';
import { twin } from '../../twin/platform';
import { fill } from '../../lib/template';
import { Icon } from './ui';

/** A KPI card's name in the menu: its label, filled in from its object. */
const cardLabel = (id: string) => {
  const k = twin.definition.kpis.find((x) => x.id === id);
  return k ? fill(k.label, twin.get(k.objectId)?.props ?? {}) : id;
};

function Check({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      role="menuitemcheckbox"
      aria-checked={on}
      onClick={onToggle}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] text-ink-200 hover:bg-ink-700/60 hover:text-ink-100"
    >
      <span className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded border ${on ? 'border-cctv bg-cctv/20 text-cctv' : 'border-ink-500'}`}>
        {on && <Icon name="check" className="h-2.5 w-2.5" />}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

/** Top-bar menu: whose view this is (each role keeps its own layout), which panels and KPI cards show, reset. */
export function LayoutMenu() {
  const [open, setOpen] = useState(false);
  const role = useWorkspace((s) => s.role);
  const setRole = useWorkspace((s) => s.setRole);
  const patch = useWorkspace((s) => s.patch);
  const setKpi = useWorkspace((s) => s.setKpi);
  const reset = useWorkspace((s) => s.reset);
  const layout = useLayout();
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const current = ROLES.find((r) => r.id === role)!;
  const hiddenCount = PANEL_IDS.filter((id) => layout.panels[id].hidden).length + layout.kpi.filter((c) => c.hidden).length;

  return (
    <div ref={box} className="relative flex items-center border-l border-ink-700/70 px-2">
      <button
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: Math.min(r.left, window.innerWidth - 310), y: r.bottom + 8 });
          setOpen(!open);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Choose a role layout, show or hide panels and KPI cards"
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition ${
          open ? 'border-cctv/50 bg-ink-700 text-ink-100' : 'border-ink-700 bg-ink-900 text-ink-200 hover:text-ink-100'
        }`}
      >
        <Icon name="layers" className="h-3.5 w-3.5" />
        <span className="whitespace-nowrap">{current.label}</span>
        <Icon name="chevron" className={`h-3 w-3 text-ink-400 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open &&
        createPortal(
        <div ref={menu} role="menu" className="panel pointer-events-auto fixed z-[200] w-[300px] rounded-xl p-2 shadow-2xl shadow-black/60" style={{ left: at.x, top: at.y }}>
          <div className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">Layout for</div>
          {ROLES.map((r) => (
            <button
              key={r.id}
              role="menuitemradio"
              aria-checked={role === r.id}
              onClick={() => setRole(r.id)}
              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left ${role === r.id ? 'bg-cctv/10' : 'hover:bg-ink-700/60'}`}
            >
              <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full border ${role === r.id ? 'border-cctv bg-cctv' : 'border-ink-500'}`} />
              <span>
                <span className={`block text-[12.5px] ${role === r.id ? 'text-ink-100' : 'text-ink-200'}`}>{r.label}</span>
                <span className="block text-[10.5px] text-ink-400">{r.hint}</span>
              </span>
            </button>
          ))}
          <p className="px-2 pb-2 pt-1 text-[10.5px] leading-snug text-ink-400">
            Each role keeps its own arrangement. Drag a panel by its title bar to move it; drop it on a side column to dock it.
          </p>

          <div className="grid grid-cols-2 gap-x-1 border-t border-ink-700/70 pt-2">
            <div>
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">Panels</div>
              {PANEL_IDS.map((id) => (
                <Check
                  key={id}
                  on={!layout.panels[id].hidden}
                  label={PANELS[id].title.replace(' · 24 h', '').replace('Live AI surveillance & alerts', 'Alerts')}
                  onToggle={() => patch(id, { hidden: !layout.panels[id].hidden, min: false, max: false })}
                />
              ))}
            </div>
            <div>
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">Top-bar KPIs</div>
              {cardIds().map((id) => {
                const c = layout.kpi.find((k) => k.id === id);
                if (!c) return null;
                return (
                  <Check
                    key={id}
                    on={!c.hidden}
                    label={cardLabel(id)}
                    onToggle={() => setKpi((cs) => cs.map((k) => (k.id === id ? { ...k, hidden: !k.hidden, float: null } : k)))}
                  />
                );
              })}
            </div>
          </div>

          <div className="mt-2 flex items-center border-t border-ink-700/70 px-1 pt-2">
            <span className="flex-1 text-[10.5px] text-ink-400">{hiddenCount ? `${hiddenCount} hidden` : 'Everything shown'}</span>
            <button
              onClick={reset}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-ink-300 hover:bg-ink-700 hover:text-ink-100"
            >
              <Icon name="reset" className="h-3.5 w-3.5" /> Reset {current.label.split(' /')[0].toLowerCase()} layout
            </button>
          </div>
        </div>,
          document.body,
        )}
    </div>
  );
}
