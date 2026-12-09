import { create } from 'zustand';

/**
 * Screen layout: where each HUD panel and top-bar KPI card sits, per role.
 *
 * Panels dock in the left or right column (in order) or float anywhere at a
 * position and size; any panel can be minimised to its title bar, maximised
 * over the work area, or closed (re-opened from the Layout menu). Each role
 * keeps its own layout, so an operator, an HSE officer and a manager can each
 * arrange the screen for their job; everything is saved in the browser.
 */

export type PanelId = 'safety' | 'presets' | 'modes' | 'sim' | 'alerts' | 'cameras' | 'drivers';
export type Side = 'left' | 'right';
export type Role = 'operator' | 'hse' | 'manager';

export const PANELS: Record<PanelId, { title: string; minW: number; minH: number; grow?: boolean }> = {
  safety: { title: 'AI safety · 24 h', minW: 220, minH: 120 },
  presets: { title: 'Camera presets', minW: 220, minH: 100 },
  modes: { title: 'View modes', minW: 220, minH: 100 },
  sim: { title: 'Simulation', minW: 220, minH: 100 },
  alerts: { title: 'Live AI surveillance & alerts', minW: 280, minH: 160, grow: true },
  cameras: { title: 'Live cameras', minW: 260, minH: 140 },
  drivers: { title: 'Drivers · fatigue & in-cab events', minW: 260, minH: 140 },
};
export const PANEL_IDS = Object.keys(PANELS) as PanelId[];

export const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: 'operator', label: 'Operator / Dispatcher', hint: 'Fleet, haulage and live cameras' },
  { id: 'hse', label: 'HSE officer', hint: 'Safety detections, alerts and cameras' },
  { id: 'manager', label: 'Manager', hint: 'Production KPIs and safety summary' },
];

// ── KPI cards (top bar) ──
export type CardId = 'coal' | 'ob' | 'sr' | 'feed' | 'clean' | 'barge' | 'port' | 'fleet' | 'heat';
export const CARD_IDS: CardId[] = ['coal', 'ob', 'sr', 'feed', 'clean', 'barge', 'port', 'fleet', 'heat'];
export type Size = 0 | 1 | 2 | 3;
export interface CardState {
  id: CardId;
  size: Size;
  min: boolean;
  float: { x: number; y: number } | null;
  hidden?: boolean;
}

export interface PanelState {
  id: PanelId;
  /** Docked column, or null when floating. */
  dock: Side | null;
  order: number;
  x: number;
  y: number;
  w: number;
  /** Floating height; null = fit content. */
  h: number | null;
  min: boolean;
  max: boolean;
  hidden: boolean;
  z: number;
}

export interface Layout {
  panels: Record<PanelId, PanelState>;
  kpi: CardState[];
  leftW: number;
  rightW: number;
}

const panel = (id: PanelId, dock: Side, order: number, p: Partial<PanelState> = {}): PanelState => ({
  id,
  dock,
  order,
  x: 300,
  y: 160,
  w: 320,
  h: null,
  min: false,
  max: false,
  hidden: false,
  z: 1,
  ...p,
});

const kpi = (visible: CardId[], size: Size = 0): CardState[] => [
  ...visible.map((id) => ({ id, size, min: false, float: null })),
  ...CARD_IDS.filter((id) => !visible.includes(id)).map((id) => ({ id, size, min: false, float: null, hidden: true })),
];

export function defaultLayout(role: Role): Layout {
  switch (role) {
    case 'hse':
      return {
        leftW: 260,
        rightW: 380,
        kpi: kpi(['heat', 'fleet', 'coal', 'port']),
        panels: {
          safety: panel('safety', 'left', 0),
          presets: panel('presets', 'left', 1),
          modes: panel('modes', 'left', 2, { min: true }),
          sim: panel('sim', 'left', 3, { min: true }),
          alerts: panel('alerts', 'right', 0),
          cameras: panel('cameras', 'right', 2),
          drivers: panel('drivers', 'right', 1),
        },
      };
    case 'manager':
      return {
        leftW: 260,
        rightW: 360,
        kpi: kpi(['coal', 'ob', 'sr', 'feed', 'clean', 'barge', 'port', 'fleet', 'heat'], 1),
        panels: {
          safety: panel('safety', 'left', 0),
          presets: panel('presets', 'left', 1, { min: true }),
          modes: panel('modes', 'left', 2, { min: true, hidden: true }),
          sim: panel('sim', 'left', 3, { min: true, hidden: true }),
          alerts: panel('alerts', 'right', 0),
          cameras: panel('cameras', 'right', 1, { hidden: true }),
          drivers: panel('drivers', 'left', 4, { min: true }),
        },
      };
    default:
      return {
        leftW: 244,
        rightW: 360,
        kpi: kpi(['fleet', 'port', 'barge', 'feed', 'clean', 'coal', 'sr']),
        panels: {
          safety: panel('safety', 'left', 3, { min: true }),
          presets: panel('presets', 'left', 0),
          modes: panel('modes', 'left', 1, { min: true }),
          sim: panel('sim', 'left', 2, { min: true }),
          alerts: panel('alerts', 'right', 0),
          cameras: panel('cameras', 'right', 1),
          drivers: panel('drivers', 'left', 4, { min: true }),
        },
      };
  }
}

const KEY = 'twin.workspace.v1';

interface Saved {
  role: Role;
  layouts: Partial<Record<Role, Layout>>;
}

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    if (s?.role) return s;
  } catch {
    /* fall through */
  }
  return { role: 'operator', layouts: {} };
}

/** Saved layouts from older versions may miss newer panels or cards: fill them in. */
function complete(role: Role, l: Layout | undefined): Layout {
  const d = defaultLayout(role);
  if (!l) return d;
  const panels = { ...d.panels };
  for (const id of PANEL_IDS) if (l.panels?.[id]) panels[id] = { ...d.panels[id], ...l.panels[id], max: false };
  const kpiCards = (l.kpi ?? []).filter((c) => CARD_IDS.includes(c.id));
  for (const c of d.kpi) if (!kpiCards.some((k) => k.id === c.id)) kpiCards.push(c);
  return { leftW: l.leftW ?? d.leftW, rightW: l.rightW ?? d.rightW, panels, kpi: kpiCards };
}

/** Transient drag feedback: where a dragged panel would dock if dropped now. */
export interface DockHint {
  id: PanelId;
  side: Side;
  index: number;
  h: number;
}

interface WorkspaceState {
  role: Role;
  layouts: Record<Role, Layout>;
  topZ: number;
  hint: DockHint | null;
  setRole: (r: Role) => void;
  patch: (id: PanelId, p: Partial<PanelState>) => void;
  raise: (id: PanelId) => void;
  dock: (id: PanelId, side: Side, index: number) => void;
  float: (id: PanelId, rect: { x: number; y: number; w: number; h: number | null }) => void;
  reveal: (id: PanelId) => void;
  setHint: (h: DockHint | null) => void;
  setColumn: (side: Side, w: number) => void;
  setKpi: (fn: (cards: CardState[]) => CardState[]) => void;
  reset: () => void;
}

const saved = loadSaved();
const allLayouts = Object.fromEntries((['operator', 'hse', 'manager'] as Role[]).map((r) => [r, complete(r, saved.layouts[r])])) as Record<Role, Layout>;

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const edit = (fn: (l: Layout) => Layout) => set((s) => ({ layouts: { ...s.layouts, [s.role]: fn(s.layouts[s.role]) } }));
  const editPanels = (fn: (p: Layout['panels']) => Layout['panels']) => edit((l) => ({ ...l, panels: fn(l.panels) }));
  return {
    role: saved.role,
    layouts: allLayouts,
    topZ: 10,
    hint: null,
    setRole: (role) => set({ role }),
    patch: (id, p) => editPanels((ps) => ({ ...ps, [id]: { ...ps[id], ...p } })),
    raise: (id) => {
      const z = get().topZ + 1;
      set({ topZ: z });
      editPanels((ps) => ({ ...ps, [id]: { ...ps[id], z } }));
    },
    dock: (id, side, index) =>
      editPanels((ps) => {
        const col = PANEL_IDS.filter((p) => p !== id && ps[p].dock === side).sort((a, b) => ps[a].order - ps[b].order);
        col.splice(Math.max(0, Math.min(index, col.length)), 0, id);
        const next = { ...ps, [id]: { ...ps[id], dock: side, max: false } };
        col.forEach((p, i) => (next[p] = { ...next[p], order: i }));
        return next;
      }),
    float: (id, r) => {
      const z = get().topZ + 1;
      set({ topZ: z });
      editPanels((ps) => ({ ...ps, [id]: { ...ps[id], dock: null, x: r.x, y: r.y, w: r.w, h: r.h, z, max: false } }));
    },
    reveal: (id) => editPanels((ps) => ({ ...ps, [id]: { ...ps[id], hidden: false, min: false } })),
    setHint: (hint) => set({ hint }),
    setColumn: (side, w) => edit((l) => ({ ...l, [side === 'left' ? 'leftW' : 'rightW']: Math.round(w) })),
    setKpi: (fn) => edit((l) => ({ ...l, kpi: fn(l.kpi) })),
    reset: () => edit(() => defaultLayout(get().role)),
  };
});

/** The active role's layout. */
export const useLayout = () => useWorkspace((s) => s.layouts[s.role]);

let saveTimer: ReturnType<typeof setTimeout> | null = null;
useWorkspace.subscribe((s, prev) => {
  if (s.layouts === prev.layouts && s.role === prev.role) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ role: s.role, layouts: s.layouts } satisfies Saved));
    } catch {
      /* private mode */
    }
  }, 250);
});
