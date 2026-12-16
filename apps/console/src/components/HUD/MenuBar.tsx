import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTwinStore } from '../../store/useTwinStore';
import { ROLES, useWorkspace } from '../../store/useWorkspace';
import { twinApi } from '../../scene/twinApi';
import { PRESETS } from '../../scene/SceneManager';
import { fetchHistory, historyConfigured } from '../../data/alertHistoryDb';
import { FAULTS, MODES, PRESET_ORDER, QUALITIES } from './ControlRail';
import { Icon } from './ui';
import { useRenamed } from './EditObject';
import { twin as twinPlatform, vehicleTypeIds } from '../../twin/platform';
import { VOCABULARY } from '../../industry';

const twinTree = twinPlatform.tree;

/**
 * Desktop-style menu bar (File, Edit, View, Settings, Help). Hidden by default:
 * it slides down when the pointer reaches the top edge of the window, or on
 * Alt / F10, and hides again shortly after the pointer leaves it.
 */

type Item =
  | { type: 'item'; label: string; kbd?: string; checked?: boolean; radio?: boolean; disabled?: boolean; run: () => void }
  | { type: 'head'; label: string }
  | { type: 'sep' };

const item = (label: string, run: () => void, o: Partial<Extract<Item, { type: 'item' }>> = {}): Item => ({ type: 'item', label, run, ...o });
const head = (label: string): Item => ({ type: 'head', label });
const sep: Item = { type: 'sep' };

// ───────────────────────── actions ─────────────────────────

function stamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function download(name: string, href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
}

function csv(rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = rows.map((r) => r.map(cell).join(',')).join('\n');
  return URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
}

async function saveScreenshot() {
  const mgr = twinApi.get();
  if (!mgr) return;
  download(`oculus-twin-${stamp()}.png`, await mgr.capture());
}

function exportOpenAlerts() {
  const alerts = useTwinStore.getState().alerts.filter((a) => !a.acknowledged);
  download(
    `open-alerts-${stamp()}.csv`,
    csv([
      ['Raised', 'Severity', 'Alert', 'Detail', 'Zone', 'Entity', 'Camera'],
      ...alerts.map((a) => [new Date(a.ts).toISOString(), a.severity, a.title, a.detail, a.zone, a.entityId, a.cameraId]),
    ]),
  );
}

async function exportHistory() {
  const rows = await fetchHistory({ limit: 1000 });
  download(
    `alert-history-${stamp()}.csv`,
    csv([
      ['Raised', 'Severity', 'Alert', 'Detail', 'Zone', 'Entity', 'Camera', 'Closed by', 'Closed at', 'Note', 'Active (s)'],
      ...rows.map((r) => [r.raised_at, r.severity, r.title, r.detail, r.zone, r.entity_id, r.camera_id, r.closed_by, r.closed_at, r.close_note, r.active_s]),
    ]),
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.();
}

// ───────────────────────── dialogs ─────────────────────────

const SHORTCUTS: [string, string][] = [
  ['0', 'Fly to the site overview'],
  [`1 – ${PRESET_ORDER.length - 1}`, 'Fly to the camera presets, in order'],
  ...MODES.map((m) => [m.kbd, m.label] as [string, string]),
  ['Space', 'Pause or resume the simulation'],
  ['Esc', 'Clear the selection'],
  ['Alt / F10', 'Show this menu bar'],
];

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[300] grid place-items-center bg-ink-950/60 backdrop-blur-[2px]" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={title} className="panel w-[420px] max-w-[92vw] rounded-xl p-5 shadow-2xl shadow-black/60">
        <div className="mb-3 flex items-center">
          <h2 className="flex-1 text-[14px] font-semibold text-ink-100">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-700 hover:text-ink-100">
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ───────────────────────── menu bar ─────────────────────────

export function MenuBar() {
  const s = useTwinStore();
  const renamed = useRenamed();
  const role = useWorkspace((w) => w.role);
  const setRole = useWorkspace((w) => w.setRole);
  const resetLayout = useWorkspace((w) => w.reset);
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'keys' | 'about' | null>(null);
  const [full, setFull] = useState(false);
  // Layers of the objects added through the Studio (types with a display).
  const layers = [...new Set(twinPlatform.definition.objectTypes.filter((t) => t.display && t.render3d?.kind !== 'none').map((t) => t.display!.layer ?? t.category ?? t.plural))];
  const bar = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setShown(true);
  };
  const scheduleHide = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setShown(false), 500);
  };

  // Close menus on outside click / Escape; Alt or F10 toggles the bar like a desktop app.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (bar.current?.contains(e.target as Node)) return;
      setOpen(null);
      setShown(false);
    };
    let altAlone = false;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        setOpen(null);
        setShown(false);
      } else if (e.key === 'F10') {
        e.preventDefault();
        setShown((v) => !v);
        setOpen(null);
      }
      altAlone = e.key === 'Alt';
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && altAlone) {
        setShown((v) => !v);
        setOpen(null);
      }
      altAlone = false;
    };
    const fs = () => setFull(!!document.fullscreenElement);
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', up);
    document.addEventListener('fullscreenchange', fs);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', up);
      document.removeEventListener('fullscreenchange', fs);
    };
  }, [open]);

  const openCount = s.alerts.filter((a) => !a.acknowledged).length;
  const closedCount = s.alerts.length - openCount;
  const twin = s.view === 'twin';
  const fly = (id: (typeof PRESET_ORDER)[number]['id']) => {
    if (!twin) s.setView('twin');
    twinApi.get()?.flyToPreset(id);
  };
  const roleLabel = ROLES.find((r) => r.id === role)!.label.split(' /')[0].toLowerCase();

  const menus: { id: string; label: string; items: Item[] }[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        item('Save screenshot (PNG)', () => void saveScreenshot(), { disabled: !twin }),
        item(`Export open alerts (CSV)`, exportOpenAlerts, { disabled: !openCount }),
        item('Export alert history (CSV)', () => void exportHistory(), { disabled: !historyConfigured }),
        sep,
        item('New object… (Studio)', () => window.open('./studio/#new', '_blank')),
        item('Open Studio (Source, Atlas, Intelligence)', () => window.open('./studio/', '_blank')),
        item('Reload twin', () => location.reload()),
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        item(`Acknowledge all open alerts${openCount ? ` (${openCount})` : ''}`, () => s.alerts.filter((a) => !a.acknowledged).forEach((a) => s.acknowledge(a.id)), {
          disabled: !openCount,
        }),
        item(`Clear closed alerts from feed${closedCount ? ` (${closedCount})` : ''}`, s.clearAcknowledged, { disabled: !closedCount }),
        sep,
        item('Deselect', () => s.select(null), { kbd: 'Esc', disabled: !s.selection }),
        item('Edit selected object…', () => s.selection && s.setEditing(s.selection.id), { disabled: !s.selection || s.selection.kind === 'camera' }),
        item('Rename an area…', () => s.setRenaming('')),
        item(`Reset ${roleLabel} layout`, resetLayout),
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        item('Digital twin', () => s.setView('twin'), { radio: true, checked: twin }),
        item('Analytics dashboard', () => s.setView('analytics'), { radio: true, checked: !twin }),
        sep,
        item('Browse data…', () => s.setBrowsing(s.selection ? twinTree.pathOf(s.selection.id) ?? '' : ''), { kbd: 'B' }),
        item('Objects table…', () => s.openTable((s.selection && twinPlatform.get(s.selection.id)?.type) || vehicleTypeIds()[0] || twinPlatform.definition.objectTypes[0]?.id || '')),
        sep,
        head('Fly to'),
        ...PRESET_ORDER.map((p) => item(renamed(PRESETS[p.id].label), () => fly(p.id), { kbd: p.key, radio: true, checked: twin && s.activePreset === p.id })),
        sep,
        head('Show'),
        ...MODES.map((m) =>
          item(m.label, () => (m.key === 'standard' ? s.setStandard() : s.toggleView(m.key)), {
            kbd: m.kbd,
            checked: m.key === 'standard' ? !s.viewModes.xray && !s.viewModes.thermal : s.viewModes[m.key],
            disabled: !twin,
          }),
        ),
        ...(layers.length
          ? [sep, head('Layers'), ...layers.map((l) => item(l, () => s.toggleLayer(l), { checked: !s.hiddenLayers.includes(l), disabled: !twin }))]
          : []),
        sep,
        item('Full screen', toggleFullscreen, { checked: full }),
      ],
    },
    {
      id: 'settings',
      label: 'Settings',
      items: [
        head('Layout for'),
        ...ROLES.map((r) => item(r.label, () => setRole(r.id), { radio: true, checked: role === r.id })),
        sep,
        head('Graphics quality'),
        ...QUALITIES.map((q) => item(q.label, () => s.setQuality(q.id), { radio: true, checked: s.quality === q.id })),
        sep,
        head('Simulation'),
        item('Paused', () => s.setPaused(!s.paused), { kbd: 'Space', checked: s.paused }),
        ...[1, 2, 4, 8].map((x) => item(`Speed ${x}×`, () => s.setTimeScale(x), { radio: true, checked: s.timeScale === x })),
        sep,
        head('Trigger a test alert'),
        ...FAULTS.map((f) => item(f.label, () => s.trigger(f.kind))),
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        item('Keyboard shortcuts', () => setDialog('keys')),
        item('About this demo', () => setDialog('about')),
        sep,
        item('Source code on GitHub', () => window.open('https://github.com/astaka-s/digitaltwin', '_blank', 'noopener')),
      ],
    },
  ];

  const visible = shown || !!open;

  return (
    <>
      {/* Hover strip along the top edge that reveals the bar. */}
      <div className="pointer-events-auto fixed inset-x-0 top-0 z-[150] h-[6px]" onPointerEnter={show} aria-hidden />
      <div
        ref={bar}
        role="menubar"
        aria-hidden={!visible}
        onPointerEnter={show}
        onPointerLeave={() => !open && scheduleHide()}
        className={`fixed inset-x-0 top-0 z-[160] flex h-8 items-center gap-0.5 border-b border-ink-700/80 bg-ink-950/92 px-2 shadow-lg shadow-black/40 backdrop-blur transition-transform duration-150 ${
          visible ? 'pointer-events-auto translate-y-0' : 'pointer-events-none -translate-y-full'
        }`}
      >
        <span className="mr-2 flex items-center gap-1.5 pl-1 text-[11.5px] font-semibold text-ink-200">
          <span className="h-2 w-2 rounded-full bg-amber" />
          OculusMining Vision
        </span>
        {menus.map((m) => (
          <div key={m.id} className="relative">
            <button
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === m.id}
              tabIndex={visible ? 0 : -1}
              onClick={() => setOpen(open === m.id ? null : m.id)}
              onPointerEnter={() => open && open !== m.id && setOpen(m.id)}
              className={`rounded-md px-2.5 py-1 text-[12.5px] transition ${open === m.id ? 'bg-ink-700 text-ink-100' : 'text-ink-200 hover:bg-ink-800 hover:text-ink-100'}`}
            >
              {m.label}
            </button>
            {open === m.id && (
              <div role="menu" className="panel scroll-thin absolute left-0 top-full mt-1 max-h-[calc(100vh-48px)] w-[270px] overflow-y-auto rounded-lg p-1 shadow-2xl shadow-black/60">
                {m.items.map((it, i) =>
                  it.type === 'sep' ? (
                    <div key={i} className="mx-2 my-1 border-t border-ink-700/70" />
                  ) : it.type === 'head' ? (
                    <div key={i} className="px-2.5 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">
                      {it.label}
                    </div>
                  ) : (
                    <button
                      key={i}
                      role={it.radio ? 'menuitemradio' : it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                      aria-checked={it.checked}
                      disabled={it.disabled}
                      onClick={() => {
                        it.run();
                        setOpen(null);
                        setShown(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-ink-200 hover:bg-ink-700/70 hover:text-ink-100 disabled:pointer-events-none disabled:opacity-40"
                    >
                      <span className="grid w-3.5 shrink-0 place-items-center">
                        {it.checked &&
                          (it.radio ? <span className="h-1.5 w-1.5 rounded-full bg-cctv" /> : <Icon name="check" className="h-3 w-3 text-cctv" />)}
                      </span>
                      <span className="flex-1 truncate">{it.label}</span>
                      {it.kbd && <span className="font-mono text-[10.5px] text-ink-400">{it.kbd}</span>}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>
        ))}
        <span className="flex-1" />
        <span className="pr-1 text-[10.5px] text-ink-400">Alt or F10 to show</span>
      </div>

      {dialog === 'keys' && (
        <Dialog title="Keyboard shortcuts" onClose={() => setDialog(null)}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
            {SHORTCUTS.map(([k, d]) => (
              <div key={k} className="contents">
                <dt className="font-mono text-ink-100">{k}</dt>
                <dd className="text-ink-300">{d}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
      {dialog === 'about' && (
        <Dialog title={`${VOCABULARY.productName} Vision · ${twinPlatform.definition.site?.name ?? 'Digital twin'}`} onClose={() => setDialog(null)}>
          <div className="space-y-2 text-[12px] leading-relaxed text-ink-300">
            <p>
              A digital twin for {VOCABULARY.industry.toLowerCase()}
              {twinPlatform.definition.description ? `: ${twinPlatform.definition.description}` : '.'}
            </p>
            <p>In this demo, vehicles, production, camera detections and alerts are simulated. Alert history is stored in a shared database, so it persists between visits.</p>
          </div>
        </Dialog>
      )}
    </>
  );
}
