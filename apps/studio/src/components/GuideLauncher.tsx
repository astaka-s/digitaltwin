import { useEffect, useRef, useState } from 'react';
import { Icon } from '@platform/ui';
import { useStudio } from '../state/studio';

/**
 * Guides, always at hand: a floating button at the bottom left opens the
 * step-by-step setups, and the switch between the simple view and all options.
 */
const GUIDES = [
  { dialog: 'new-object' as const, icon: 'plus', title: 'Add a new object', sub: 'Any sensor, device, system or list: pick its kind, connect it, check the data, add it to the Atlas.' },
  { dialog: 'tracker' as const, icon: 'truck', title: 'Connect a vehicle GPS tracker', sub: 'GPS and engine data (OBD-II / J1939) from a tracker in a vehicle, until the vehicle moves in the twin.' },
  { dialog: 'maker-cloud' as const, icon: 'gauge', title: 'Connect a machine maker’s cloud', sub: 'Engine hours, fuel, DEF and loads from KOMTRAX, VisionLink and other makers (ISO 15143-3), onto each registered machine.' },
  { dialog: 'router-health' as const, icon: 'server', title: 'Watch routers', sub: 'Teltonika routers on machines and poles: online, signal, temperature, and what goes down with them.' },
  { dialog: 'pole-power' as const, icon: 'bolt', title: 'Watch pole power', sub: 'Battery, solar and inverter of CCTV poles and trailers over Modbus through their router; how long the battery lasts.' },
  { dialog: 'kit' as const, icon: 'eye', title: 'Add driver monitoring', sub: 'In-cab cameras (drowsiness, phone, seatbelt) and engine data for the fleet.' },
];

export function GuideLauncher() {
  const [open, setOpen] = useState(false);
  const openDialog = useStudio((s) => s.openDialog);
  const simple = useStudio((s) => s.simple);
  const setSimple = useStudio((s) => s.setSimple);
  const draft = useStudio((s) => s.draft);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={ref} className={`fixed left-4 z-40 ${draft ? 'bottom-12' : 'bottom-4'}`}>
      {open && (
        <div role="menu" aria-label="Guides" className="panel mb-2 w-[340px] rounded-xl p-1.5 shadow-2xl">
          <div className="px-2.5 pb-1 pt-1.5 text-[10.5px] uppercase tracking-[0.14em] text-ink-400">Step-by-step guides</div>
          {GUIDES.map((g) => (
            <button
              key={g.dialog}
              role="menuitem"
              onClick={() => (setOpen(false), openDialog(g.dialog))}
              className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-ink-800"
            >
              <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md bg-amber/15 text-amber">
                <Icon name={g.icon} className="h-3.5 w-3.5" />
              </span>
              <span>
                <span className="block text-[12.5px] font-medium text-ink-100">{g.title}</span>
                <span className="block text-[11.5px] leading-snug text-ink-400">{g.sub}</span>
              </span>
            </button>
          ))}
          <div className="mx-2 my-1.5 border-t border-ink-700" />
          <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 hover:bg-ink-800">
            <span className="flex-1">
              <span className="block text-[12.5px] text-ink-100">Show all options</span>
              <span className="block text-[11.5px] text-ink-400">{simple ? 'Now: the main page of each step only.' : 'Now: every page, including the editors behind the asset pages (twin types, objects, mappings), site agents, cameras and the API.'}</span>
            </span>
            <input type="checkbox" role="switch" checked={!simple} onChange={(e) => setSimple(!e.target.checked)} className="h-4 w-4 accent-amber" aria-label="Show all options" />
          </label>
        </div>
      )}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-full border border-amber/40 bg-ink-900 px-4 py-2.5 text-[13px] font-medium text-ink-100 shadow-xl shadow-black/40 transition hover:border-amber hover:bg-ink-850"
      >
        <Icon name="flow" className="h-4 w-4 text-amber" />
        Guides
      </button>
    </div>
  );
}
